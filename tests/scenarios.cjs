// Run with Node, Playwright and Edge against the local web server.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')

async function test() {
  const browser = await chromium.launch({channel:'msedge',headless:true})
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(4000)
    const errors = [], calls = []
    page.on('pageerror', e=>errors.push(e.message))
    page.on('dialog', d=>d.accept())
    let empty = true, fail = true
    await page.route('**/api/run/**', route=>{
      const req = route.request(), id = Number(req.url().split('/').pop())%1000
      calls.push({id,...req.postDataJSON()})
      let data = {list:[{id:42}]}, ok = true
      if(id===660 && empty) { data=[]; empty=false }
      if(id===690) data = {order:{order_no:'ABC123'}}
      if(id===715) data = {}
      if(id===697 && fail) {ok=false;fail=false}
      return route.fulfill({json:{ok,status:200,checks:{mock:ok},body:{data},ms:10,env:'test',time:1,case:531316000+id}})
    })
    await page.goto('http://127.0.0.1:8001/')
    const click = selector=>page.locator(selector).click()
    const fill = (key,value)=>page.locator('[data-param="'+key+'"]').fill(value)
    const start = async()=>{
      await click('#flowStart')
      await page.waitForFunction(()=>!document.querySelector('#env').disabled)
    }
    const select = name=>page.locator('#flowMenu button').filter({hasText:name}).click()
    const done = async()=>assert.equal(await page.locator('#flowStart').innerText(),'已完成')
    await click('#scenarioTab')
    assert.equal(await page.locator('#flowMenu button').count(),8)
    await start()
    assert.deepEqual(calls.map(c=>c.id),[658,659,660])
    assert.equal(calls[2].values['path.stadiumId'],'42')
    await fill('fieldId','13')
    await start()
    await done()
    assert.equal(calls.at(-1).values['path.fieldId'],'13')
    await page.selectOption('#env','prod')
    assert.equal(await page.locator('.step.done').count(),0)
    await page.selectOption('#env','test')
    await done()
    for (const name of ['公开球局','公开录像','产品查询']) {
      await select(name)
      await start()
      await done()
    }
    await select('用户中心')
    const count = calls.length
    await start()
    assert.equal(calls.length,count)
    await click('#login')
    await page.fill('#token','fake-token')
    await click('#save')
    for (const name of ['用户中心','我的预约']) {
      await select(name)
      await start()
      await done()
    }
    for (const name of ['预约下单','录像下单']) {
      await select(name)
      if(name==='录像下单')await fill('recording_name','test')
      await fill('store_id','123')
      await fill('start_time','2030-01-01T12:00')
      await fill('end_time','2030-01-01T13:00')
      await start()
      assert.equal(await page.locator('#flowStart').innerText(),'确认并创建订单')
      assert.equal(calls.at(-1).values['query.start_time'],'2030-01-01 12:00:00')
      await start()
      if(name==='录像下单')await fill('orderNo','ABC123')
      await start()
      await done()
      assert.equal(calls.at(-1).values['path.orderNo'],'ABC123')
    }
    assert.deepEqual(calls.slice(-7).map(c=>c.id),[692,690,697,697,716,715,710])
    await page.setViewportSize({width:390,height:800})
    assert.equal(await page.evaluate(()=>document.body.scrollWidth),390)
    await click('#cases')
    assert.equal(await page.locator('#list .item').count(),123)
    assert.deepEqual(errors,[])
    console.log('OK: 8 scenarios, resume, order guards, environment isolation, ordinary cases')
  } finally {
    await browser.close()
  }
}
test().catch(e=>{console.error(e); process.exitCode=1})
