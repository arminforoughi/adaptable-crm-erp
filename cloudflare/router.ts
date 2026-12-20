import type {} from '@fastify/cookie';import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify'
import {parseCookie,stringifySetCookie} from 'cookie'
import {registerRoutes,type Options} from '../server/routes.ts'
import {Fail} from '../server/auth.ts'

type Handler=(req:FastifyRequest,rep:FastifyReply)=>unknown
type ErrorHandler=(err:unknown,req:FastifyRequest,rep:FastifyReply)=>unknown
// Register the same application routes without Fastify's runtime compiler.
export async function router(opts:Options){
 const routes: Array<{method:string,path:string,pattern:URLPattern,handle:Handler}>=[]
 const hooks:Record<string,Handler[]>={onRequest:[],preHandler:[]}
 let onError:ErrorHandler
 const route=(method:string)=>(path:string,handle:Handler)=>routes.push({method,path,pattern:new URLPattern({pathname:path}),handle})
 await registerRoutes({
   get:route('GET'),post:route('POST'),
   addHook:(stage:string,handler:Handler)=>hooks[stage].push(handler),
   setErrorHandler:(fn:ErrorHandler)=>{onError=fn}
 } as unknown as FastifyInstance,opts)
 return async(request:Request)=>{
   const url=new URL(request.url)
   const method=request.method==='HEAD'?'GET':request.method
   const route=routes.find(r=>r.method===method&&r.pattern.test(url.href))
   if(!route)return new Response('Not found',{status:404})
   const req={method,params:route.pattern.exec(url.href)!.pathname.groups,routeOptions:{url:route.path},headers:Object.fromEntries(request.headers),ip:request.headers.get('cf-connecting-ip')||'127.0.0.1',query:Object.fromEntries(url.searchParams),cookies:parseCookie(request.headers.get('cookie')||'')} as unknown as FastifyRequest
   const headers=new Headers()
   let status=200
   const reply={
    code(n:number){status=n;return this},
    headers(v:Record<string,string>){for(const [k,value] of Object.entries(v))headers.set(k,value);return this},
    type(v:string){headers.set('content-type',v);return this},
    header(k:string,v:string){headers.set(k,v);return this},
    send(v:unknown){return v},
    setCookie(name:string,value:string,options:object){headers.append('set-cookie',stringifySetCookie({name,value,...options}));return this},
    clearCookie(name:string,options:object){return this.setCookie(name,'',{...options,maxAge:0})},
    redirect(target:string){headers.set('location',target);status=302;return ''}
   }
   const rep=reply as unknown as FastifyReply
   let result
   try{
    for(const fn of hooks.onRequest)await fn(req,rep)
    if(method==='POST'){
      if(request.headers.get('content-type')?.split(';')[0]!=='application/json')throw new Fail(415,'JSON required')
      const raw=await request.text()
      if(raw.length>4194304)throw new Fail(413,'Request too large')
      try{req.body=JSON.parse(raw)}catch{throw new Fail(400,'Invalid JSON')}
    }
    for(const fn of hooks.preHandler)await fn(req,rep)
    result=await route.handle(req,rep)
   }catch(e){result=await onError(e,req,rep)}
   if(!headers.has('content-type')){headers.set('content-type','application/json');result=JSON.stringify(result)}
   return new Response(request.method==='HEAD'?null:result as BodyInit,{headers,status})
 }
}
