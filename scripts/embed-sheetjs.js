const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const sourcePath = path.join(root, 'xlsx.mini.min.js');
const htmlPath = path.join(root, 'ui.html');
const codePath = path.join(root, 'code.js');
const marker = '<!-- ECOM_FILL_XLSX -->';
const banner = '/*! xlsx.js';

function sheetJsSource() {
  const source = fs.readFileSync(sourcePath, 'utf8').replace(/^\uFEFF/, '');
  new vm.Script(source, { filename: 'xlsx.mini.min.js' });
  const context = {};
  vm.runInNewContext(source, context, { filename: 'xlsx.mini.min.js' });
  if (!context.XLSX || context.XLSX.version !== '0.20.3' || !context.XLSX.utils || !context.XLSX.read) {
    throw new Error('xlsx.mini.min.js did not install SheetJS 0.20.3');
  }
  if (source.includes(marker)) {
    throw new Error('xlsx.mini.min.js contains the SheetJS marker');
  }
  return source.replace(/<\/script/gi, '<\\/script');
}

function repairHtml() {
  let html = fs.readFileSync(htmlPath, 'utf8');
  const bannerAt = html.indexOf(banner);
  if (bannerAt !== -1) {
    const start = html.lastIndexOf('<script>', bannerAt);
    const end = html.indexOf('</script>', bannerAt);
    if (start === -1 || end === -1) {
      throw new Error('Could not find the embedded SheetJS script in ui.html');
    }
    html = html.slice(0, start) + marker + '\n' + html.slice(end + '</script>'.length);
  }
  if (!html.includes(marker)) {
    throw new Error('ui.html is missing the SheetJS marker');
  }
  fs.writeFileSync(htmlPath, html);
}

function embedIntoCode(source) {
  if (!fs.existsSync(codePath)) {
    throw new Error('code.js is missing. Compile code.ts first.');
  }
  const code = fs.readFileSync(codePath, 'utf8');
  const assignment = 'var SHEETJS_SOURCE = ' + JSON.stringify(source) + ';\n';
  const prefix = 'var SHEETJS_SOURCE = ';
  if (code.startsWith(prefix)) {
    const lineEnd = code.indexOf('\n');
    fs.writeFileSync(codePath, assignment + code.slice(lineEnd + 1));
    return;
  }
  fs.writeFileSync(codePath, assignment + code);
}

function verifyEmbedded(source) {
  const code = fs.readFileSync(codePath, 'utf8');
  const lineEnd = code.indexOf('\n');
  const bag = {};
  vm.runInNewContext(code.slice(0, lineEnd), bag);
  if (bag.SHEETJS_SOURCE !== source) {
    throw new Error('code.js did not keep the SheetJS source');
  }
  const html = fs.readFileSync(htmlPath, 'utf8');
  if (!html.includes(marker) || html.includes(banner)) {
    throw new Error('ui.html still contains a copy of SheetJS');
  }
  const script = '<script>\n' + source + '\n</script>';
  const injected = html.split(marker).join(script);
  const start = injected.indexOf(script);
  const closeAt = start + script.length;
  if (start === -1 || injected.indexOf('</script>', start) !== closeAt - '</script>'.length) {
    throw new Error('The SheetJS script would be cut off inside ui.html');
  }
}

function embed() {
  const source = sheetJsSource();
  repairHtml();
  embedIntoCode(source);
  verifyEmbedded(source);
}

function watch() {
  const tsc = spawn('npx', ['tsc', '-p', 'tsconfig.json', '--watch', '--preserveWatchOutput'], {
    cwd: root,
    shell: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let pending = '';
  tsc.stdout.on('data', (chunk) => {
    const text = chunk.toString();
    process.stdout.write(text);
    pending += text;
    if (pending.includes('Watching for file changes')) {
      pending = '';
      try {
        embed();
        console.log('Embedded SheetJS 0.20.3 into code.js');
      } catch (error) {
        console.error(error instanceof Error ? error.message : error);
      }
    }
    if (pending.length > 20000) {
      pending = pending.slice(-2000);
    }
  });
}

if (process.argv.includes('--watch')) {
  watch();
} else {
  embed();
  console.log('Embedded SheetJS 0.20.3 into code.js');
}
