import type { ReactNode } from 'react';
import clsx from 'clsx';
import Link from '@docusaurus/Link';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import Layout from '@theme/Layout';
import Heading from '@theme/Heading';
import HomepageFeatures from '@site/src/components/HomepageFeatures';

import styles from './index.module.css';

function HomepageHeader(): ReactNode {
  const { siteConfig } = useDocusaurusContext();
  const appUrl = siteConfig.customFields?.appUrl as string;
  return (
    <header className={clsx('hero hero--primary', styles.heroBanner)}>
      <div className="container">
        <div className={styles.heroContent}>
          <div className={styles.heroText}>
            <Heading as="h1" className="hero__title">
              Own Your Words
            </Heading>
            <p className={clsx('hero__subtitle', styles.heroSubtitle)}>
              The self-hosted collaborative writing platform for novelists,
              screenwriters, and creative teams. Write together in real time on
              a server you control.
            </p>
            <div className={styles.buttons}>
              <Link
                className="button button--secondary button--lg"
                href={appUrl}
              >
                Try Inkweld
              </Link>
              <Link
                className="button button--outline button--lg"
                to="/docs/installation"
              >
                Self-Host It
              </Link>
              <Link
                className="button button--outline button--lg"
                to="/features"
              >
                Explore Features
              </Link>
            </div>
            <div className={styles.heroMeta}>
              <span className={styles.badge}>🔒 Self-Hosted</span>
              <span className={styles.badge}>🆓 Open Source</span>
              <span className={styles.badge}>⚡ Real-Time</span>
            </div>
          </div>
          <div className={styles.heroImage}>
            <img
              src="/img/generated/editor-desktop-light.png"
              alt="Inkweld Editor"
              className={clsx(styles.screenshot, styles.screenshotLight)}
            />
            <img
              src="/img/generated/editor-desktop-dark.png"
              alt="Inkweld Editor"
              className={clsx(styles.screenshot, styles.screenshotDark)}
            />
          </div>
        </div>
      </div>
    </header>
  );
}

function DemoTour(): ReactNode {
  return (
    <section className={styles.demo}>
      <div className="container">
        <Heading as="h2" className={styles.demoTitle}>
          See It in Action
        </Heading>
        <p className={styles.demoText}>
          Mention a character as you write, then open their page, your timeline,
          and the web of relationships around them.
        </p>
        {(['light', 'dark'] as const).map((scheme) => (
          <picture
            key={scheme}
            className={
              scheme === 'light'
                ? styles.screenshotLight
                : styles.screenshotDark
            }
          >
            <source
              media="(prefers-reduced-motion: reduce)"
              srcSet={`/img/generated/demo-tour-${scheme}.png`}
            />
            {/* Lazy, so the hidden color scheme is never downloaded */}
            <img
              src={`/img/generated/demo-tour-${scheme}.gif`}
              alt="A tour of Inkweld: linking a character while writing a scene, then opening the character's page, the timeline, and the relationship chart"
              className={styles.demoImage}
              width={1620}
              height={990}
              loading="lazy"
            />
          </picture>
        ))}
      </div>
    </section>
  );
}

export default function Home(): ReactNode {
  return (
    <Layout
      title="Self-Hosted Collaborative Writing"
      description="Inkweld is a self-hosted collaborative writing platform for novelists, screenwriters, and creative teams. Real-time editing, worldbuilding tools, and complete data ownership."
    >
      <HomepageHeader />
      <main>
        <DemoTour />
        <HomepageFeatures />
      </main>
    </Layout>
  );
}
