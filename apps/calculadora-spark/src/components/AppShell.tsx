import type { ComponentChildren } from 'preact';
import appConfig from '../../app.config.json';

export function AppShell({ children }: Readonly<{ children: ComponentChildren }>) {
  return (
    <div class="app-shell">
      <header class="app-shell__header">
        <section class="hero-compact" aria-labelledby="spark-title">
          <h1 id="spark-title">{appConfig.title}</h1>
          <p>{appConfig.description}</p>
        </section>
      </header>
      <main>{children}</main>
    </div>
  );
}
