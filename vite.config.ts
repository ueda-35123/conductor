import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/**
 * オフライン用の Service Worker（pwa/sw.js）に、アプリのファイルの一覧と版を埋め込んで dist/sw.js に出す。
 * 版はファイルの中身から決めるので、中身が変わったときだけ新しい版になる。
 */
function serviceWorker(): Plugin {
  return {
    name: 'conductor-service-worker',
    apply: 'build',
    // index.html も一覧と版に入るよう、ほかのプラグインのあとで動かす
    enforce: 'post',
    generateBundle(_, bundle) {
      const hash = createHash('sha256');
      const files: string[] = [];
      for (const [fileName, item] of Object.entries(bundle)) {
        files.push(fileName);
        hash.update(fileName);
        hash.update(item.type === 'chunk' ? item.code : item.source);
      }
      for (const fileName of readdirSync('public')) {
        if (bundle[fileName]) continue;
        files.push(fileName);
        hash.update(fileName);
        hash.update(readFileSync(`public/${fileName}`));
      }
      // ページそのもの（./）も入れる。index.html は ./ と同じ中身
      const precache = ['./', ...files.sort().map((f) => `./${f}`)];
      const source = readFileSync('pwa/sw.js', 'utf8')
        .replace('__VERSION__', hash.digest('hex').slice(0, 12))
        .replace('__PRECACHE__', JSON.stringify(precache, null, 2));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [serviceWorker()],
});
