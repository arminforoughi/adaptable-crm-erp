import {readFileSync,writeFileSync} from 'node:fs';
import {build} from 'esbuild';
await build({entryPoints:['web/documents.js'],outfile:'web/documents.bundle.js',bundle:true,format:'esm',platform:'browser',minify:true});
writeFileSync('web/pdf.worker.mjs',readFileSync('node_modules/pdfjs-dist/build/pdf.worker.min.mjs'));
const paths=['index.html','web/builder.html','web/builder.js','web/experience.js','web/live.js','web/hills.jpg','web/og.jpg','web/tellbase-icon.svg',
'web/documents.bundle.js','web/pdf.worker.mjs',
...Array.from({length:10},(_,i)=>`web/art/hero-${String(i+1).padStart(2,'0')}.svg`),
'ai/instructions/create.md','ai/instructions/edit.md','ai/instructions/seed.md','ai/instructions/files.md','ai/examples/studio.json','ai/examples/service.json','ai/examples/warehouse.json','ai/examples/projects.json',
'migrations/001_init.sql','migrations/002_builder.sql','migrations/003_workos.sql','migrations/004_ai_usage.sql','migrations/005_record_source.sql','migrations/006_attachments.sql'];
writeFileSync('cloudflare/assets.json',JSON.stringify(Object.fromEntries(paths.map(p=>[p,readFileSync(p,/\.(jpg|png)$/.test(p)?'base64':'utf8')]))));
