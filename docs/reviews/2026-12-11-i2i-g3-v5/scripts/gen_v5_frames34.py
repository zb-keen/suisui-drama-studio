import sqlite3, json, base64, urllib.request, urllib.error, pathlib, subprocess, time, sys
from PIL import Image

HOME = pathlib.Path.home() / 'workspace/goals/3d-3d-studio-capability-pipeline'
ROOT = HOME / 'files/suisui-drama-studio'
db = sqlite3.connect(ROOT / 'data/suisui.sqlite3')
api_key, base_url = db.execute("SELECT api_key, base_url FROM ai_service_configs WHERE id=2").fetchone()
url = base_url.rstrip('/') + '/api/v1/services/aigc/multimodal-generation/generation'

V2 = HOME / 'hidden_files/probe-imgs-v2'
OUT = HOME / 'files/pilot-g1'

def compress(src, dst, width=810):
    im = Image.open(src).convert('RGB')
    im = im.resize((width, int(im.height * width / im.width)))
    im.save(dst, quality=85)
    return dst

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

LOCK = ("林晚（长直黑发，米白高领针织衫、浅蓝直筒牛仔裤、米白板鞋，身上没有任何包）；"
        "陈恺（短黑发侧分，深灰西装外套、蓝色牛仔衬衫、黑色西裤、黑色皮鞋）。"
        "两人的脸必须与定妆照是同一个人。")

which = sys.argv[1]
if which == 'f3':
    master = compress(OUT / 'frame2-v5-master3.png', V2 / 'master3.jpg')
    gen('wan2.7-image', [master, V2 / 'linwan-clean.jpg', V2 / 'chenkai-clean.jpg'],
        "图1是上一镜的定版画面，图2、图3是两位演员的定妆照。生成下一镜的真人写实电影剧照，竖屏构图："
        "与图1完全相同的机位、构图、咖啡馆场景、桌椅摆法和午后光线；两人的座位不变——林晚坐远端卡座、陈恺坐近端扶手椅，隔桌面对面，"
        "她面前的桌面上仍是那只白色瓷咖啡杯配杯碟。"
        "桌面上只有这一只杯子，不要出现第二只杯子。"
        "只改变动作和表情：林晚的一只手刚把那只白咖啡杯放回桌面、手轻搭在杯旁，她正看着陈恺开口说话，神情平静笃定；"
        "陈恺的得意笑容僵住、收敛，抬起的手放了下来，略显错愕地看着她。"
        + LOCK,
        OUT / 'frame3-v5.png')
elif which == 'f4':
    prev = compress(OUT / 'frame3-v5.png', V2 / 'frame3.jpg')
    gen('wan2.7-image', [prev, V2 / 'linwan-clean.jpg', V2 / 'chenkai-clean.jpg'],
        "图1是上一镜的定版画面，图2、图3是两位演员的定妆照。生成下一镜的真人写实电影剧照，竖屏构图："
        "与图1完全相同的机位、构图、咖啡馆场景、桌椅摆法和午后光线；两人的座位不变——林晚坐远端卡座、陈恺坐近端扶手椅，隔桌面对面，"
        "她面前的桌面上仍是那只白色瓷咖啡杯配杯碟，不许消失。"
        "只改变动作和表情：陈恺上身前倾、双手撑在桌沿，臀部刚刚离开椅子呈半起身姿态，表情错愕震惊、正盯着林晚；"
        "林晚稳坐不动，平静地看着他。"
        + LOCK,
        OUT / 'frame4-v5.png')
print('DONE')
