import json
LANES = {
 "zh": {"legend": ("Infini 负责", "你的网站负责"), "font": '"Noto Serif SC",serif', "body": '"Noto Serif SC",serif',
   "lanes": [
    ("按单收款", [("s","客户下单"),("s","网站建单"),("i","跳到 Infini<br>付款页"),("i","客户付款"),("i","Infini<br>通知网站"),("s","网站发货")]),
    ("充值到余额", [("s","用户点充值"),("s","网站申请<br>收款地址"),("i","用户转到<br>专属地址"),("i","Infini<br>确认入账"),("i","Infini<br>通知网站"),("s","网站加余额")]),
    ("付款出去", [("s","用户申请<br>提现"),("s","后台审核"),("i","Infini<br>链上打款"),("i","钱到用户钱包")]),
 ]},
 "en": {"legend": ("Infini handles", "Your site handles"), "font": '"Source Serif 4",serif', "body": '"Source Serif 4",serif',
   "lanes": [
    ("Per-order<br>checkout", [("s","Customer<br>orders"),("s","Site creates<br>an order"),("i","Infini<br>checkout page"),("i","Customer<br>pays"),("i","Infini<br>notifies site"),("s","Site<br>ships")]),
    ("Top up<br>to balance", [("s","User opens<br>top-up"),("s","Site gets an<br>address"),("i","User sends to<br>their address"),("i","Infini<br>confirms"),("i","Infini<br>notifies site"),("s","Site credits<br>balance")]),
    ("Pay out", [("s","User asks<br>to withdraw"),("s","Admin<br>approves"),("i","Infini sends<br>on-chain"),("i","Funds reach<br>the wallet")]),
 ]},
}
W, X0, STEP = 1280, 322, 166
for lang, d in LANES.items():
    rows=[]
    for li,(title, st) in enumerate(d["lanes"]):
        y = 160 + li*170
        x_end = X0 + STEP*(len(st)-1)
        rows.append(f'<div class="lane" style="top:{y-22}px">{title}</div>')
        rows.append(f'<div class="line" style="top:{y}px;left:{X0}px;width:{x_end-X0+26}px"></div>')
        rows.append(f'<div class="head" style="top:{y-6}px;left:{x_end+22}px"></div>')
        for k,(who,label) in enumerate(st):
            x = X0 + STEP*k
            rows.append(f'<div class="m {who}" style="top:{y}px;left:{x}px"></div>')
            rows.append(f'<div class="lab {who}" style="top:{y+26}px;left:{x-84}px">{label}</div>')
    html=f'''<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@500;600;900&family=Source+Serif+4:opsz,wght@8..60,500;8..60,600;8..60,700&display=block" rel="stylesheet">
<style>
*{{margin:0;padding:0;box-sizing:border-box}}
html,body{{width:{W}px;height:640px;background:#F3EEE4;color:#1C1A17;overflow:hidden}}
body{{position:relative;font-family:{d["body"]}}}
.lane{{position:absolute;left:56px;width:250px;font-family:{d["font"]};font-weight:700;font-size:32px;line-height:1.22}}
.line{{position:absolute;height:2px;background:#1C1A17;transform:translateY(-1px)}}
.head{{position:absolute;width:0;height:0;border-left:11px solid #1C1A17;border-top:6px solid transparent;border-bottom:6px solid transparent}}
.m{{position:absolute;transform:translate(-50%,-50%)}}
.m.s{{width:16px;height:16px;border-radius:50%;background:#F3EEE4;border:3px solid #1C1A17}}
.m.i{{width:18px;height:18px;border-radius:3px;background:#BF3A27}}
.lab{{position:absolute;width:168px;text-align:center;font-size:25px;line-height:1.36;font-weight:500}}
.lab.i{{color:#9E2C1C}}
.legend{{position:absolute;right:60px;top:40px;display:flex;gap:30px;font-size:23px;font-weight:500;align-items:center}}
.legend span{{display:flex;align-items:center;gap:10px}}
</style></head><body>
<div class="legend"><span><i class="m i" style="position:static;transform:none;display:inline-block"></i>{d["legend"][0]}</span><span><i class="m s" style="position:static;transform:none;display:inline-block"></i>{d["legend"][1]}</span></div>
{"".join(rows)}
</body></html>'''
    open(f"flow-{lang}.html","w").write(html)
