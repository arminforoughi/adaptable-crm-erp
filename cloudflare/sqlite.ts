import type {Db,Q} from '../server/db.ts'
import type {DurableObjectStorage} from '@cloudflare/workers-types'

// Keep the logical schema shared with the Node server. SQLite uses rowid for
// insertion order and JSON text for the PostgreSQL JSONB columns.
function schema(sql:string){
 return sql.replace(/create index on (\w+)\s*\(([^)]+)\)/g,(_,table,columns)=>`create index ${table}_${columns.replace(/\W+/g,'_')} on ${table} (${columns})`)
  .replace(/bigint generated always as identity primary key/g,'integer primary key autoincrement')
 .replace(/seq bigint generated always as identity,/g,'')
 .replace(/default now\(\)/g,'default CURRENT_TIMESTAMP')
 .replace(/\buuid\b|\bjsonb\b|\btimestamptz\b/g,'text')
 .replace(/\bworkos_id text unique/,'workos_id text; create unique index workos_user on users(workos_id)')
}
export function database(storage:DurableObjectStorage,files:Record<string,string>):Db{
 const sql=storage.sql
 storage.transactionSync(()=>{
   sql.exec('create table if not exists migrations(name text primary key)')
   for(const name of Object.keys(files).filter(n=>n.startsWith('migrations/')).sort()){
    if(sql.exec('select name from migrations where name=?',name).toArray().length)continue
    sql.exec(schema(files[name]))
    sql.exec('insert into migrations values(?)',name)
   }
 })
 const q:Q=async(input,args=[])=>{
   if(input.startsWith('set transaction isolation'))return []
   const values:(number|string|null)[]=[]
    const statement=input
     .replace(/\bupdate (\w+) (\w+) set\b/g,'update $1 as $2 set')
    .replace(/ for (?:share|update)$/,'')
    .replace(/now\(\) \+ \$(\d+)::interval/g,"datetime('now', $$$1)")
    .replace(/now\(\)/g,'CURRENT_TIMESTAMP')
    .replace(/\$(\d+)::date \+ 14/g,"date($$$1,'+14 days')")
    .replace(/to_char\((.+?), 'YYYY-MM-DD'\)/g,'$1')
    .replace(/\bx\.seq\b|order by seq/g,v=>v.includes('order')?'order by rowid':'x.rowid')
    .replace(/= any\((\$\d+)::text\[\]\)/g,'in (select value from json_each($1))')
    .replace('i, n from unnest($3::text[], $4::numeric[]) with ordinality as u(i, n, o) order by o','a.value,b.value from json_each($3) a join json_each($4) b on a.key=b.key order by a.key')
    .replace(/::(float8|jsonb|uuid|text|date)/g,'')
    .replace(/\$(\d+)/g,(_,index)=>{
     const x=args[Number(index)-1]
     values.push(x==null?null:typeof x==='boolean'?Number(x):Array.isArray(x)?JSON.stringify(x):x as string|number)
     return '?'
    })
   try{
    const rows=sql.exec(statement,...values).toArray()
    for(const r of rows)for(const k of Object.keys(r)){
      if(['cells','spec','cfg','f'].includes(k)&&typeof r[k]==='string')r[k]=JSON.parse(r[k] as string)
      if(['admin','studio','paid','hasAccount'].includes(k))Object.assign(r,{[k]:!!r[k]})
    }
    return rows
   }catch(e){
    if(String(e).includes('UNIQUE constraint'))throw Object.assign(new Error('Duplicate'),{code:'23505'})
    if(String(e).includes('FOREIGN KEY constraint'))throw Object.assign(new Error('Missing record'),{code:'23503'})
    throw e
   }
 }
 return {q,tx:fn=>storage.transaction(async()=>fn(q)),close:async()=>{}}
}
