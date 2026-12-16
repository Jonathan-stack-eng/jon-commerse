import {check} from './store.js'

export function turnstileConfig(env){
  const {JON_TURNSTILE_SITE_KEY:siteKey,JON_TURNSTILE_SECRET:secret,JON_TURNSTILE_HOST:hostname}=env
  if(!siteKey&&!secret&&!hostname)return null
  check(siteKey&&secret&&hostname,'Completa la configuración de Turnstile')
  return {siteKey,secret,hostname}
}

export async function verifyTurnstile(config,token,action,request=fetch){
  if(!config)return
  check(typeof token==='string'&&token.length>0&&token.length<=2048,'Completa la verificación de seguridad',403)
  let result
  try{
    const response=await request('https://challenges.cloudflare.com/turnstile/v0/siteverify',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(4000),
      body:new URLSearchParams({secret:config.secret,response:token})
    })
    if(!response.ok)throw Error('Siteverify no disponible')
    result=await response.json()
  }catch{
    check(false,'La verificación no está disponible. Reintenta.',503)
  }
  check(result?.success===true&&result.hostname===config.hostname&&result.action===action,
    'Verificación inválida o vencida. Inténtalo de nuevo.',403)
}
