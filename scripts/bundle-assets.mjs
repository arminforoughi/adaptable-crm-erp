import {readFileSync,writeFileSync} from 'node:fs';
const paths=['index.html','web/builder.html','web/builder.js','web/live.js','web/hills.jpg','web/og.jpg','web/tellbase-icon.svg',
'ai/instructions/create.md','ai/instructions/edit.md','ai/examples/studio.json',
'migrations/001_init.sql','migrations/002_builder.sql','migrations/003_workos.sql','migrations/004_ai_usage.sql'];
writeFileSync('cloudflare/assets.json',JSON.stringify(Object.fromEntries(paths.map(p=>[p,readFileSync(p,/\.(jpg|png)$/.test(p)?'base64':'utf8')]))));
