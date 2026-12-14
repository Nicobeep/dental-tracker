from playwright.sync_api import sync_playwright
from pathlib import Path
import json
pw=sync_playwright().start()
b=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
p=b.new_context().new_page(); p.set_default_timeout(7000)
p.on('pageerror',lambda e:print('ERROR',e))
p.on('console',lambda msg:print(msg.text[:180]))
p.on('dialog',lambda d:d.accept())
url='http://127.0.0.1:8473/'
p.goto(url)
pw1='exampletest123'
def fill(n,v):p.fill('[name='+n+']',v)
def click(t):p.get_by_role('button',name=t,exact=True).first.click()
def act(t):p.locator('[data-act="'+t+'"]').first.click()
def login(new=False):
 fill('user','test');fill('password',pw1);click('Create account' if new else 'Unlock');p.wait_for_selector('#search')
login(True)

click('+ Patient');fill('patientId','P-101');fill('alerts','Test allergy');click('Save patient')
click('+ Treatment');fill('treatment','Synthetic');click('Save')
click('+ Recall');click('Save')
click('+ Follow-up');click('Save')
for width in [1280,360]:
 p.set_viewport_size({'width':width,'height':800})
 for name in ['Today','Calendar','Recalls','Patients']:
  act(name)
  p.wait_for_selector('nav [aria-current="page"][data-act="'+name+'"]')
  assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),name
  if name=='Today':assert p.get_by_text('Today',exact=True).first.is_visible()
  if name=='Recalls':
   act('pickRecall');fill('find','101');click('Next');p.wait_for_selector('[name=nextDue]');click('Cancel')
 act('direct');click('Cancel');p.fill('#search','101');act('open');act('jump');act('back');p.wait_for_selector('text=Search results')
 print('ok',width)
