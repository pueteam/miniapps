import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import appConfig from './app.config.json';

function getPagesBase() {
  const repo = process.env.GITHUB_REPOSITORY?.split('/')?.[1] || process.env.VITE_REPO_NAME || '';
    return repo ? `/${repo}/${appConfig.name}/` : `/${appConfig.name}/`;
}

const base = getPagesBase();

export default defineConfig({
  base,
  plugins: [
    preact()
  ]
});
