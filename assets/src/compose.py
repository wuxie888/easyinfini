import os
D=os.path.dirname(os.path.abspath(__file__))
F='<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@500;700;900&family=Inter:wght@500;600&family=JetBrains+Mono:wght@500&display=block" rel="stylesheet">'
INK="#13161C"
def w(name, html): open(os.path.join(D,name),"w").write(html)
# social 1280x640 from social.png (2:1); banner uses the same layout at native 1774x887
for name,W,H in (("social.html",1280,640),("banner.html",887,443.5)):
    k=W/1280
    w(name,f'''<!doctype html><html><head><meta charset="utf-8">{F}<style>*{{margin:0;padding:0}}
html,body{{width:{W}px;height:{H}px;overflow:hidden}}body{{position:relative;background:url(r3/banner2b.png) center/{W}px {H}px no-repeat;color:{INK};font-family:"Noto Sans SC"}}
.wm{{position:absolute;left:{60*k}px;top:{214*k}px;width:{356*k}px}}
.zh{{position:absolute;left:{69*k}px;top:{318*k}px;font-size:{31*k}px;line-height:1.35;font-weight:900}}
.en{{position:absolute;left:{70*k}px;top:{418*k}px;font:500 {19*k}px Inter,sans-serif}}
</style></head><body><img class="wm" src="final/wordmark.png"><div class="zh">让 AI 把 Infini 收款<br>接进你的网站</div><div class="en">Let your AI add Infini payments to your website</div></body></html>''')
# steps
STEPS={"zh":[("r2/s1","装上插件","/plugin install easyinfini@easyinfini"),("r3/s2b","跟 AI 说要接什么","「给我的网站接上 Infini 收款」<br>它问清语言和框架再动手写"),("r3/s3b","网站开始收款","付款页 回调 入账 对账<br>USDT USDC 银行卡都能收")],
       "en":[("r2/s1","Install","/plugin install easyinfini@easyinfini"),("r3/s2b","Ask your AI","\"Add Infini payments to my site\"<br>It checks your stack, then writes the code"),("r3/s3b","Your site takes payments","Checkout, webhooks, reconciliation<br>USDT, USDC and cards")]}
for lang,steps in STEPS.items():
    cells="".join(f'<div class="c"><div class="im" style="background-image:url({s}.png)"></div><h3>{t}</h3><p class="{"code" if d.startswith("/") else ""}">{d}</p></div>' for s,t,d in steps)
    fam='"Noto Sans SC"' if lang=="zh" else 'Inter,"Noto Sans SC"'
    w(f"steps-{lang}.html",f'''<!doctype html><html><head><meta charset="utf-8">{F}<style>*{{margin:0;padding:0;box-sizing:border-box}}
html,body{{width:1200px;height:500px;overflow:hidden;background:#F3DDCC}}body{{color:{INK};font-family:{fam};display:flex;gap:0;padding:0 30px}}
.c{{flex:1;display:flex;flex-direction:column;align-items:center;text-align:center}}
.im{{width:370px;height:340px;background-size:400px 400px;background-position:center 50%;-webkit-mask-image:radial-gradient(closest-side,#000 74%,transparent 100%);mask-image:radial-gradient(closest-side,#000 74%,transparent 100%)}}
h3{{font-size:30px;font-weight:900;margin-top:6px}}
p{{font-size:18px;line-height:1.6;font-weight:500;margin-top:10px}}
p.code{{font:500 14.5px "JetBrains Mono",monospace}}
</style></head><body>{cells}</body></html>''')
print("ok")
