import { themes as prismThemes } from 'prism-react-renderer';
import type { Config } from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';
import type * as OpenApiPlugin from 'docusaurus-plugin-openapi-docs';

// This runs in Node.js - Don't use client-side code here (browser APIs, JSX...)

// Public URL of this docs site (keep static/CNAME and the GitHub Pages custom
// domain in step). preview.inkweld.org redirects here.
const siteUrl = 'https://inkweld.org';

/**
 * URL of the hosted Inkweld app that the "Open App" links point to.
 *
 * Set INKWELD_APP_URL at build time to point somewhere specific. Otherwise it
 * follows the docs domain: the docs at `<sub>.inkweld.org` link to the app at
 * `<sub>.inkweld.app` (inkweld.org → inkweld.app). Every app links back to
 * inkweld.org (`frontend/src/app/config/docs-links.ts`).
 */
function resolveAppUrl(docsUrl: string): string {
  let override = process.env.INKWELD_APP_URL?.trim() ?? '';
  while (override.endsWith('/')) {
    override = override.slice(0, -1);
  }
  if (override) {
    return override;
  }
  const url = new URL(docsUrl);
  url.hostname = url.hostname.replace(/(^|\.)inkweld\.org$/, '$1inkweld.app');
  return url.origin;
}

const appUrl = resolveAppUrl(siteUrl);

const config: Config = {
  title: 'Inkweld Docs',
  tagline: 'Guides for writing with, hosting and developing Inkweld',
  favicon: 'img/favicon.ico',

  // Future flags, see https://docusaurus.io/docs/api/docusaurus-config#future
  future: {
    v4: true, // Improve compatibility with the upcoming Docusaurus v4
  },

  // Set the production url of your site here
  url: siteUrl,
  // Set the /<baseUrl>/ pathname under which your site is served
  // For GitHub pages deployment, it is often '/<projectName>/'
  baseUrl: '/',

  // GitHub pages deployment config.
  // If you aren't using GitHub pages, you don't need these.
  organizationName: 'bobbyquantum', // Usually your GitHub org/user name.
  projectName: 'inkweld', // Usually your repo name.

  onBrokenLinks: 'throw',

  customFields: {
    appUrl,
  },

  // Even if you don't use internationalization, you can use this field to set
  // useful metadata like html lang. For example, if your site is Chinese, you
  // may want to replace "en" with "zh-Hans".
  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  presets: [
    [
      'classic',
      {
        docs: {
          sidebarPath: './sidebars.ts',
          // Please change this to your repo.
          // Remove this to remove the "edit this page" links.
          editUrl:
            'https://github.com/bobbyquantum/inkweld/edit/main/docs/site/',
          docItemComponent: '@theme/ApiItem', // Derived from docusaurus-theme-openapi-docs
        },
        blog: false,
        theme: {
          customCss: './src/css/custom.css',
        },
      } satisfies Preset.Options,
    ],
  ],

  plugins: [
    function nodePolyfillPlugin() {
      return {
        name: 'node-polyfill-plugin',
        configureWebpack() {
          return {
            resolve: {
              fallback: {
                path: require.resolve('path-browserify'),
              },
            },
          };
        },
      };
    },
    [
      '@docusaurus/plugin-content-docs',
      {
        id: 'user-guide',
        path: 'docs-user-guide',
        routeBasePath: 'user-guide',
        sidebarPath: './sidebars-user-guide.ts',
        editUrl: 'https://github.com/bobbyquantum/inkweld/edit/main/docs/site/',
      },
    ],
    [
      'docusaurus-plugin-openapi-docs',
      {
        id: 'api',
        docsPluginId: 'classic',
        config: {
          inkweld: {
            specPath: 'static/openapi.json',
            outputDir: 'docs/api',
            sidebarOptions: {
              groupPathsBy: 'tag',
              categoryLinkSource: 'tag',
            },
          } satisfies OpenApiPlugin.Options,
        },
      },
    ],
  ],

  themes: ['docusaurus-theme-openapi-docs', '@docusaurus/theme-mermaid'],

  // Enable Mermaid diagrams
  markdown: {
    mermaid: true,
  },

  themeConfig: {
    // Shown on top of every page. Remove it, and the warning under "Quick
    // Start" in README.md, a few releases after 1.0.0-beta.12. Readers who
    // closed the bar see it again when the id changes.
    announcementBar: {
      id: 'docker-texts-beta-12',
      content:
        '⚠️ <strong>Updating Docker from 1.0.0-beta.11 or earlier?</strong> You could lose your texts. <a href="/docs/installation/docker#updating">Check where they are first</a>',
      backgroundColor: '#fde68a',
      textColor: '#1a1a1a',
      isCloseable: true,
    },
    // Mermaid theme configuration
    mermaid: {
      theme: { light: 'default', dark: 'forest' },
    },
    // Inkweld social card
    image: 'img/generated/editor-desktop-dark.png',
    colorMode: {
      defaultMode: 'dark',
      disableSwitch: false,
      respectPrefersColorScheme: false,
    },
    navbar: {
      title: 'Inkweld',
      logo: {
        alt: 'Inkweld Logo',
        src: 'img/logo.png',
      },
      items: [
        {
          to: '/features',
          position: 'left',
          label: 'Features',
        },
        {
          to: '/screenshots',
          position: 'left',
          label: 'Screenshots',
        },
        {
          type: 'docSidebar',
          sidebarId: 'projectSidebar',
          position: 'left',
          label: 'Docs',
        },
        {
          to: '/user-guide/',
          position: 'left',
          label: 'User Guide',
          activeBaseRegex: '/user-guide/',
        },
        {
          type: 'docSidebar',
          sidebarId: 'apiSidebar',
          position: 'left',
          label: 'API',
        },
        {
          href: appUrl,
          label: 'Open App',
          position: 'right',
          className: 'navbar-app-link',
        },
        {
          href: 'https://github.com/bobbyquantum/inkweld',
          label: 'GitHub',
          position: 'right',
        },
      ],
    },
    footer: {
      style: 'dark',
      links: [
        {
          title: 'Docs',
          items: [
            {
              label: 'Features',
              to: '/features',
            },
            {
              label: 'Screenshot Gallery',
              to: '/screenshots',
            },
            {
              label: 'Installation',
              to: '/docs/installation',
            },
            {
              label: 'Configuration',
              to: '/docs/configuration',
            },
            {
              label: 'User Guide',
              to: '/user-guide/',
            },
          ],
        },
        {
          title: 'Installation',
          items: [
            {
              label: 'Docker',
              to: '/docs/installation/docker',
            },
            {
              label: 'Cloudflare Workers',
              to: '/docs/installation/cloudflare',
            },
            {
              label: 'Native Binary',
              to: '/docs/installation/native-bun',
            },
          ],
        },
        {
          title: 'Community',
          items: [
            {
              label: 'Discussions',
              href: 'https://github.com/bobbyquantum/inkweld/discussions',
            },
            {
              label: 'Issues',
              href: 'https://github.com/bobbyquantum/inkweld/issues',
            },
            {
              label: 'API Reference',
              to: '/api',
            },
          ],
        },
        {
          title: 'More',
          items: [
            {
              label: 'Open App',
              href: appUrl,
            },
            {
              label: 'GitHub',
              href: 'https://github.com/bobbyquantum/inkweld',
            },
            {
              label: 'Privacy Policy',
              to: '/privacy',
            },
          ],
        },
      ],
      copyright: `Copyright © ${new Date().getFullYear()} Inkweld.`,
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
