import {DurableObject} from 'cloudflare:workers'
import {router} from './router.ts'
import {workosConfig} from '../server/workos.ts'
import assets from './assets.json'
import {database} from './sqlite.ts'
type Env=Record<'APP_URL'|'WORKOS_API_KEY'|'WORKOS_CLIENT_ID'|'WORKOS_OWNER_EMAIL'|'WORKOS_COOKIE_PASSWORD'|'FIREWORKS_API_KEY'|'NEXUS_MODEL',string>&{STORE:DurableObjectNamespace<Tellbase>}
export class Tellbase extends DurableObject<Env>{
  private server?:ReturnType<typeof router>
  async fetch(request:Request){
    const env=this.env
    if(!this.server){
      const {STORE,...settings}=env;const workos=workosConfig(settings)
      if(!workos) return new Response('Sign-in unavailable',{status:503})
      const db=database(this.ctx.storage,assets)
      this.server=router({assets,db,appUrl:env.APP_URL,setupToken:'',workos,nexus:{key:env.FIREWORKS_API_KEY,model:env.NEXUS_MODEL}})
    }
    return (await this.server)(request)
  }
}
export default {
 async fetch(req:Request,env:Env){
  if(!['GET','POST','HEAD'].includes(req.method))return new Response('Method not allowed',{status:405})
  return env.STORE.getByName('main').fetch(req)
 }
} satisfies ExportedHandler<Env>
