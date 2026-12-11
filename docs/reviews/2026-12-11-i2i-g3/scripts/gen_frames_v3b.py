import sqlite3, json, base64, urllib.request, urllib.error, pathlib, subprocess, sys, time

HOME = pathlib.Path.home() / 'workspace/goals/3d-3d-studio-capability-pipeline'
ROOT = HOME / 'files/suisui-drama-studio'
db = sqlite3.connect(ROOT / 'data/suisui.sqlite3')
api_key, base_url = db.execute("SELECT api_key, base_url FROM ai_service_configs WHERE id=2").fetchone()
url = base_url.rstrip('/') + '/api/v1/services/aigc/multimodal-generation/generation'

def b64(p):
    return "data:image/jpeg;base64," + base64.b64encode(pathlib.Path(p).read_bytes()).decode()

imgs = HOME / 'hidden_files/probe-imgs'
base_refs = [imgs / 'ref1.jpg', imgs / 'ref2.jpg', imgs / 'ref3.jpg']

PROMPT = ("图1是女主角林晚的定妆照，图2是男主角陈恺的定妆照，图3是高档咖啡馆内景（落地窗沿着一侧，窗边成排的木桌与卡座）。"
          "生成一张真人写实电影剧照，竖屏，中近景双人镜头：画面里只有一张木桌，陈恺与林晚隔着这张桌子面对面坐着、目光互相注视对方，"
          "画面左侧是陈恺、右侧是林晚，林晚身后就是落地窗，陈恺身后是店内过道与吧台。"
          "陈恺（严格保持图2的长相、发型，深灰西装配牛仔衬衫），林晚（严格保持图1的长相，长发披肩，米白高领针织衫）。"
          "画面只取桌面到两人腰部以上，不要拍到地面。"
          "此刻：林晚刚把一只白色咖啡杯放回她面前的桌面，手还轻搭在杯旁，她正看着陈恺的眼睛、平静笃定地开口说话；"
          "陈恺正看着她，脸上的得意笑容正在僵住、慢慢收敛，笑意消失。"
          "两人必须四目相对，不要看向窗外、不要看向别处。桌上只有这一只咖啡杯。两人面部必须与各自定妆照是同一个人，午后光线。")

dest = HOME / 'files/pilot-g1/frame3-wan27.png'
if dest.exists():
    dest.unlink()
content = [{"image": b64(p)} for p in base_refs] + [{"text": PROMPT}]
body = {"model": "wan2.7-image",
        "input": {"messages": [{"role": "user", "content": content}]},
        "parameters": {"size": "720*1280", "n": 1, "watermark": False}}
req = urllib.request.Request(url, data=json.dumps(body).encode(), method='POST',
                             headers={'Content-Type': 'application/json',
                                      'Authorization': f'Bearer {api_key}'})
out = None
for attempt in range(3):
    try:
        with urllib.request.urlopen(req, timeout=900) as resp:
            out = json.loads(resp.read())
        break
    except urllib.error.HTTPError as e:
        print(f'HTTP {e.code}', e.read()[:300])
        break
    except Exception as e:
        print(f'attempt {attempt} conn error: {type(e).__name__}')
        time.sleep(10)
if out is not None:
    print(f'code={out.get("code")} usage={out.get("usage")}')
    img_url = None
    for ch in (out.get('output') or {}).get('choices') or []:
        for part in (ch.get('message') or {}).get('content') or []:
            if part.get('type') == 'image':
                img_url = part.get('image')
    if img_url:
        ok = False
        for attempt in range(12):
            subprocess.run(['curl', '-sL', '-C', '-', '--max-time', '120', '-o', str(dest), img_url])
            try:
                from PIL import Image
                Image.open(dest).load()
                ok = True
                break
            except Exception:
                pass
        print('SAVED ' + str(dest.stat().st_size) if ok else 'DOWNLOAD FAILED')
    else:
        print('NO IMAGE')
print('DONE')
