import { fileURLToPath } from 'node:url';
import { test as appTest, openSection, createWorkspace } from './app';
const dir='/tmp/claude-1000/s/743802039667/scratchpad/s9-shots2';
const test = appTest.extend<{act:(c:any)=>Promise<any>}>({ script: fileURLToPath(new URL('./day-hub.ts', import.meta.url)),
 act: async({hub},use)=>use(async(c)=>(await fetch(hub.control()??'',{method:'POST',body:JSON.stringify(c)})).json())});
for (const scheme of ['light','dark'] as const) test(`shots ${scheme}`, async({app:{page},act},info)=>{
 const shot=(n:string)=>page.screenshot({path:`${dir}/${n}-${info.project.name}-${scheme}.png`});
 await page.emulateMedia({colorScheme:scheme});
 for (const k of ['OPS','PLATFORM','INFRASTRUCTURE']) { await act({do:'setWorkflow',site:'acme',projectKey:k,type:'kanban',statuses:[{name:'To do',category:'todo'}]}); await act({do:'addTicket',site:'acme',key:k+'-1',summary:'Work on '+k,sprint:null}); }
 await act({do:'addTicket',site:'acme',key:'WEB-1',summary:'Fix sign in'});
 await openSection(page,'Connections'); await page.getByRole('button',{name:'Add connection'}).click();
 const d=page.getByRole('dialog'); await d.getByLabel('Service').selectOption('Jira'); await d.getByLabel('Label').fill('J'); await d.getByLabel('Site address').fill('https://acme.atlassian.net'); await d.getByLabel('Account email').fill('sam@acme.com'); await d.getByLabel('Token').fill('jira-e2e-secret-token'); await d.getByRole('button',{name:'Save connection'}).click(); await d.waitFor({state:'hidden'});
 await openSection(page,'Tickets'); await page.getByText(/have no sprints/).waitFor(); await shot('tickets');
 await openSection(page,'Time');
 await page.getByLabel('Day',{exact:true}).and(page.locator('input')).fill('2025-12-30');
 for (const [k,n] of [['WEB-1','Found the cause in the retry queue, wrote a failing test for it, and talked to the vendor about the limits of their sandbox, which refuses more than ten calls a minute. Next is the fix itself.'],['OPS-1','Short note']] as const){
  await page.getByRole('button',{name:'Log time',exact:true}).click(); await d.getByRole('combobox').fill(k); await d.getByRole('option').first().click(); await d.getByRole('button',{name:'1h',exact:true}).click(); await d.getByLabel('Note (optional)').fill(n);
  if(k==='OPS-1'){ await page.route('**/time/entries',async r=>{await r.fetch();await r.abort();},{times:1}); await d.getByRole('button',{name:'Log time'}).click(); await d.getByText(/didn't answer/).waitFor(); await shot('lost'); }
  await d.getByRole('button',{name:'Log time'}).click(); await d.waitFor({state:'hidden'}); }
 await page.mouse.move(0,0); await page.waitForTimeout(300); await shot('time');
 await page.getByRole('button',{name:'Delete WEB-1 entry'}).click(); await page.waitForTimeout(400); await shot('delete'); await d.getByRole('button',{name:'Cancel'}).click();
 await page.getByRole('link',{name:'WEB-1'}).first().click(); await page.getByRole('list',{name:'Tracked time'}).waitFor(); await page.getByRole('list',{name:'Tracked time'}).scrollIntoViewIfNeeded(); await shot('ticket');
});
