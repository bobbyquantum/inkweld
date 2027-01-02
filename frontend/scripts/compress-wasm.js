/**
 * Compresses static assets with Brotli for deployment.
 *
 * 1. For WASM files: REPLACES the original with compressed version (for Cloudflare Pages 25MB limit).
 * 2. For the fonts of PDFs (.ttf): the same, because a server would otherwise hold 40 MB of them.
 * 3. For other assets: Creates a .br sidecar file for servers that support pre-compressed assets.
 *
 * Usage: node compress-wasm.js [dist directory, default ../dist/browser]
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const DIST_DIR = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(__dirname, '..', 'dist', 'browser');
const NGSW_PATH = path.join(DIST_DIR, 'ngsw.json');
const SIZE_LIMIT_MB = 25;

// Extensions to compress
const COMPRESS_EXTENSIONS = new Set([
  '.js',
  '.css',
  '.html',
  '.json',
  '.wasm',
  '.ttf',
  '.svg',
  '.xml',
  '.webmanifest',
]);

function findFiles(dir) {
  let results = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results = results.concat(findFiles(fullPath));
    } else {
      results.push(fullPath);
    }
  }

  return results;
}

function compress(content, quality = zlib.constants.BROTLI_MAX_QUALITY) {
  return zlib.brotliCompressSync(content, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality },
  });
}

// At the best quality, all of them together would take minutes.
const FONT_QUALITY = 9;

// ngsw.json keeps the hash ng build recorded for the uncompressed file. The file
// is served with Content-Encoding: br, so the service worker hashes the decoded
// bytes; a hash of the compressed bytes would fail that check, leaving the file
// uncached and the service worker in degraded mode. The same goes for the fonts.
function compressWasm(filePath, sizeMB, compressed) {
  console.log(
    `\n${path.relative(DIST_DIR, filePath)}: ${sizeMB.toFixed(2)} MB`
  );
  if (sizeMB > SIZE_LIMIT_MB) {
    console.log(
      `  ⚠️  Exceeds ${SIZE_LIMIT_MB}MB limit - REPLACING original...`
    );
  } else {
    console.log(`  ✓ Compressing in-place...`);
  }
  fs.writeFileSync(filePath, compressed);
}

function compressAssets() {
  if (!fs.existsSync(DIST_DIR)) {
    console.log('No dist directory found at', DIST_DIR);
    process.exit(0);
  }

  // Load ngsw.json if it exists to remove the hashes of edge-modified URLs below
  let ngsw = null;
  if (fs.existsSync(NGSW_PATH)) {
    ngsw = JSON.parse(fs.readFileSync(NGSW_PATH, 'utf8'));
    console.log('Loaded ngsw.json for hash updates...');
  }

  const files = findFiles(DIST_DIR);
  console.log(`Found ${files.length} files to check...`);

  let compressedCount = 0;
  let replacedCount = 0;
  let fontCount = 0;

  for (const filePath of files) {
    const ext = path.extname(filePath).toLowerCase();
    if (!COMPRESS_EXTENSIONS.has(ext) || filePath.endsWith('.br')) {
      continue;
    }
    // ngsw.json is handled separately after hash updates to avoid a stale sidecar
    if (filePath === NGSW_PATH) {
      continue;
    }

    const stats = fs.statSync(filePath);
    const sizeMB = stats.size / (1024 * 1024);
    const content = fs.readFileSync(filePath);

    // If it's a WASM file, we REPLACE it in-place
    // This ensures we stay under Cloudflare's 25MB limit and simplifies headers
    if (ext === '.wasm') {
      compressWasm(filePath, sizeMB, compress(content));
      replacedCount++;
    } else if (ext === '.ttf') {
      fs.writeFileSync(filePath, compress(content, FONT_QUALITY));
      fontCount++;
    } else {
      // Otherwise, create a .br sidecar file
      fs.writeFileSync(`${filePath}.br`, compress(content));
      compressedCount++;
    }
  }

  // Remove hashes for URLs that Cloudflare Pages may modify at the edge.
  // Cloudflare injects analytics scripts into HTML responses, which changes
  // the content hash. Without a matching hash, NGSW enters degraded mode
  // and stops caching entirely. Removing the hash lets NGSW still prefetch
  // and cache these URLs — it just skips hash verification for them.
  // Content-hashed files (JS/CSS chunks) are unaffected and still verified.
  if (ngsw?.hashTable) {
    const edgeModifiedUrls = ['/index.html'];
    for (const url of edgeModifiedUrls) {
      if (ngsw.hashTable[url]) {
        delete ngsw.hashTable[url];
        console.log(`  Removed hash for ${url} (edge-modified by CDN)`);
      }
    }
  }

  // Save updated ngsw.json and re-compress it so the .br sidecar reflects the
  // updated hash table (the sidecar written during the main loop used stale content)
  if (ngsw) {
    try {
      const updatedNgswContent = JSON.stringify(ngsw, null, 2);
      fs.writeFileSync(NGSW_PATH, updatedNgswContent);
      console.log('\n✅ Updated ngsw.json');

      fs.writeFileSync(
        `${NGSW_PATH}.br`,
        compress(Buffer.from(updatedNgswContent))
      );
    } catch (err) {
      console.error('❌ Failed to update ngsw.json or its .br sidecar:', err);
      process.exit(1);
    }
  }

  console.log(`\n✅ Done!`);
  console.log(`   - Created ${compressedCount} .br sidecar files`);
  console.log(`   - Replaced ${replacedCount} large WASM files`);
  console.log(`   - Replaced ${fontCount} fonts`);
}

compressAssets();
