import sqlite3, json, base64, urllib.request, urllib.error, pathlib, subprocess, time
from PIL import Image

HOME = pathlib.Path.home() / 'workspace/goals/3d-3d-studio-capability-pipeline'
ROOT = HOME / 'files/suisui-drama-studio'
db = sqlite3.connect(ROOT / 'data/suisui.sqlite3')
api_key, base_url = db.execute("SELECT api_key, base_url FROM ai_service_configs WHERE id=2").fetchone()
url = base_url.rstrip('/') + '/api/v1/services/aigc/multimodal-generation/generation'

V2 = HOME / 'hidden_files/probe-imgs-v2'
OUT = HOME / 'files/pilot-g1'

def b64(p):
    return "data:image/jpeg;base64," + base64.b64encode(pathlib.Path(p).read_bytes()).decode()

def gen(model, refs, prompt, dest):
    content = [{"image": b64(p)} for p in refs] + [{"text": prompt}]
    body = {"model": model,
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
            print(f'{dest.name}: HTTP {e.code}', e.read()[:300])
            return False
        except Exception:
            time.sleep(10)
    if out is None:
        print(f'{dest.name}: FAILED')
        return False
    print(f'{dest.name}: usage={out.get("usage")}')
    img_url = None
    for ch in (out.get('output') or {}).get('choices') or []:
        for part in (ch.get('message') or {}).get('content') or []:
            if part.get('type') == 'image':
                img_url = part.get('image')
    if not img_url:
        print(f'{dest.name}: NO IMAGE')
        return False
    for attempt in range(12):
        subprocess.run(['curl', '-sL', '-C', '-', '--max-time', '120', '-o', str(dest), img_url])
        try:
            Image.open(dest).load()
            print(f'{dest.name}: SAVED {dest.stat().st_size}')
            return True
        except Exception:
            pass
    print(f'{dest.name}: DOWNLOAD FAILED')
    return False

gen('wan2.7-image',
    [V2 / 'frame1-ref.jpg', V2 / 'linwan-clean.jpg', V2 / 'chenkai-clean.jpg'],
    "图1是本片第一镜的定版画面，图2、图3是两位演员的定妆照。生成最后一镜的真人写实电影剧照，竖屏构图："
    "与图1完全相同的机位、咖啡馆场景、桌椅摆法和午后光线（落地窗在画面右侧、玻璃店门在画面左侧、吧台在远端）。"
    "只改变人物状态：林晚已经离座，正拎着一只米白色托特包沿过道走向画面左侧的玻璃店门，侧身朝向店门、脚步朝门；"
    "她原来坐的远端卡座座位空着。陈恺坐在近端那把扶手椅上（就是图1前景里空着的那把椅子，不是林晚的座位），"
    "扭头望向左侧店门方向的林晚，神情错愕落寞。两人之间的桌面上放两只同款白色瓷咖啡杯配杯碟。"
    "林晚（长直黑发，米白高领针织衫、浅蓝直筒牛仔裤、米白板鞋，本镜拎米白托特包）；"
    "陈恺（短黑发侧分，深灰西装外套、蓝色牛仔衬衫、黑色西裤、黑色皮鞋）。"
    "两人的脸必须分别与图2、图3是同一个人。",
    OUT / 'frame5-v5.png')
print('DONE')
