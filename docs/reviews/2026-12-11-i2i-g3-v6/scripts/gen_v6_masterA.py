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

# v6 Master A: OTS over Lin Wan's shoulder -> Chen Kai. Refs: ONLY the two clean portraits.
gen('wan2.7-image', [V2 / 'chenkai-clean.jpg', V2 / 'linwan-clean.jpg'],
    "图1是陈恺定妆照，图2是林晚定妆照。真人写实电影剧照，9:16竖屏，过肩中近景："
    "镜头架在林晚右肩后方略偏侧处，越过林晚的肩背，拍摄隔桌正对面的陈恺；只取桌面到两人胸腰以上，不出现地板、不出现椅子腿。"
    "前景右下角：虚化的林晚背影——黑色长发与米白色高领针织衫的肩背，她背对镜头坐着，不露正脸。"
    "中景下方正中：一张浅原木色方桌横亘在两人之间，桌面靠近林晚一侧放着一只白色瓷咖啡杯配杯碟，桌面其余干净，画面中只有这一张桌子。"
    "中景主体：陈恺隔着木桌正对林晚，坐在一把深棕色木框软包卡座椅里，面朝镜头方向略偏右看着林晚，"
    "上身微微后仰靠着椅背，一只手在桌面上方自信地比划，嘴角带着得意自负的笑意、正夸夸其谈。"
    "背景：画面左侧是一整排黑色边框落地窗，午后暖金色阳光从左侧窗外斜射进来，打在木桌和陈恺侧脸上；"
    "画面右侧与深处是暖暗色调的高档咖啡馆内景与微虚化的金色吊灯。"
    "陈恺的长相、侧分短黑发与图1严格一致，穿深灰西装外套、蓝色牛仔衬衫、黑色西裤；"
    "林晚与图2是同一个人，穿米白高领针织衫、浅蓝直筒牛仔裤，身上没有任何包。"
    "桌面清晰地隔在林晚背影与陈恺之间，人物比例自然，电影浅景深质感，色调克制写实。",
    OUT / 'frame2-v6-masterA.png')
print('DONE')
