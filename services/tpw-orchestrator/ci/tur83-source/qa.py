from playwright.sync_api import sync_playwright
from pathlib import Path
import json, hashlib
root=Path(__file__).parent
results=[]
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
 for width,height in [(1440,1000),(390,844)]:
  page=b.new_page(viewport={'width':width,'height':height},device_scale_factor=1)
  errors=[];remote=[]
  page.on('pageerror',lambda e:errors.append(str(e)))
  page.on('request',lambda r:remote.append(r.url) if r.url.startswith(('http:','https:')) else None)
  page.route('http://**/*',lambda route:route.abort());page.route('https://**/*',lambda route:route.abort())
  page.set_content((root/'index.html').read_text()); checks={}
  def check(k,condition): checks[k]=bool(condition)
  check('tr_initial',page.locator('html').get_attribute('lang')=='tr' and page.locator('#newsGrid article').count()==3)
  check('atlas_three',page.locator('#phoneGrid article').count()==3)
  check('tr_no_overflow',page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
  page.screenshot(path=str(root/f'tr-{width}.png'),full_page=True)
  page.locator('#newsSearch').fill('batarya');check('news_filter',page.locator('#newsGrid article').count()==1)
  page.locator('#newsGrid summary').click();check('article_expands',page.locator('#newsGrid details').get_attribute('open') is not None)
  page.locator('#newsSearch').fill('zzzz');check('empty_news',page.locator('#newsEmpty').is_visible());page.locator('#newsSearch').fill('')
  page.locator('#phoneSearch').fill('F-03');check('atlas_filter',page.locator('#phoneGrid article').count()==1)
  page.locator('#phoneGrid button').click();check('compare_selection',page.locator('#b').input_value()=='C' and page.locator('#rows').inner_text().find('Bilinmiyor')>=0)
  page.locator('#diff').check();check('unknown_not_difference',page.locator('#rows tr').count()==0 and page.locator('#compareEmpty').is_visible())
  page.locator('#diff').uncheck();page.locator('#phoneSearch').fill('');page.locator('#b').select_option('B')
  page.locator('[data-lang=en]').click();check('en_switch',page.locator('html').get_attribute('lang')=='en' and page.locator('#newsGrid h3').first.inner_text()=='Fictional display lab')
  check('en_no_overflow',page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
  check('dp_disabled',page.locator('#dp').inner_text().find('DISABLED')>=0)
  page.evaluate('window.scrollTo(0,0)');page.screenshot(path=str(root/f'en-{width}.png'),full_page=True)
  page.locator('#a').focus();page.keyboard.press('Tab');check('keyboard_focus',page.evaluate('document.activeElement.id')=='b')
  check('no_js_error',not errors);check('no_remote_request',not remote)
  results.append({'viewport':[width,height],'checks':checks,'errors':errors,'remote':remote});page.close()
 version=b.version;b.close()
report={'scope':'LOCAL_STANDALONE_SYNTHETIC_PREVIEW_NOT_INTEGRATED','browser':version,'html_sha256':hashlib.sha256((root/'index.html').read_bytes()).hexdigest(),'results':results,'pass':sum(sum(x['checks'].values()) for x in results),'total':sum(len(x['checks']) for x in results),'physical_safari':'NOT_RUN','production':'HARD_NO_GO'}
(root/'qa.json').write_text(json.dumps(report,indent=2));print(json.dumps(report,indent=2));assert report['pass']==report['total']
