import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const template = (await readFile('../window.html', 'utf8')).replace('/*STYLE*/',await readFile('../workbench.css','utf8'));
if (!template.includes('<script>/*BUNDLE*/</script>') || !template.includes("script-src 'unsafe-inline'")) {
  throw Error('Check the viewer template and CSP before packaging');
}
const bundle = await build({
  absWorkingDir: process.cwd(),
  entryPoints: ['../viewer.mjs'], bundle: true, write: false, target: 'chrome130',
  minify: true, charset: 'utf8',
  banner: { js: 'window.webkit.messageHandlers.host.listen((action,msg)=>window.receive(action,msg));' }
});
const script = bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script').replace(/\r\n?/g, '\n');
const hash = createHash('sha256').update(script).digest('base64');
const html = template
  .replace("script-src 'unsafe-inline'", `base-uri 'none'; form-action 'none'; script-src 'sha256-${hash}'`)
  .replace('/*BUNDLE*/', () => script);
await mkdir('out', { recursive: true });
await writeFile('out/window.html', html);
await copyFile('../../node_modules/three/LICENSE', 'out/Three-LICENSE.txt');
