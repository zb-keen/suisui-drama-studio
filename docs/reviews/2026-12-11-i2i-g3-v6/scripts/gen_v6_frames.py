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

which = sys.argv[1]
if which == 'f3':
    gen('wan2.7-image', [V2 / 'linwan-clean.jpg', V2 / 'chenkai-clean.jpg'],
        "图1是林晚定妆照，图2是陈恺定妆照。真人写实电影剧照，9:16竖屏，过肩中近景："
        "镜头架在陈恺左肩后方略偏侧处，越过他的肩背，拍摄隔桌正对面的林晚；只取桌面到两人胸腰以上，不出现地板、不出现椅子腿。"
        "前景左下角：虚化的陈恺背影——深灰色西装的左肩与后脑侧影，他背对镜头坐着，不露正脸。"
        "中景下方正中：一张浅原木色方桌横亘在两人之间，桌面靠近林晚一侧放着一只白色瓷咖啡杯配杯碟，桌面其余干净，画面中只有这一张桌子。"
        "中景主体：林晚隔着木桌正对陈恺，坐姿端正、背靠深棕色木框软包卡座椅，一只手刚把那只白咖啡杯放回桌面、指尖轻搭在杯碟旁，"
        "她抬眼直视前景陈恺的方向，神情平静笃定、微微启唇正在说话。"
        "背景：画面右侧是一整排黑色边框落地窗，午后暖金色阳光从右侧窗外斜射进来；画面左侧与深处是暖暗色调的高档咖啡馆内景、"
        "微虚化的深灰吧台与金色吊灯。"
        "林晚的长相、长直黑发与图1严格一致，穿米白高领针织衫、浅蓝直筒牛仔裤，身上没有任何包；"
        "陈恺与图2是同一个人，穿深灰西装外套、蓝色牛仔衬衫、黑色西裤。"
        "桌面清晰地隔在陈恺背影与林晚之间，人物比例自然，电影浅景深质感，色调克制写实。",
        OUT / 'frame3-v6.png')
elif which == 'f4':
    master = compress(OUT / 'frame2-v6-masterA.png', V2 / 'masterA.jpg')
    gen('wan2.7-image', [master, V2 / 'chenkai-clean.jpg', V2 / 'linwan-clean.jpg'],
        "图1是上一镜的定版画面，图2、图3是两位演员的定妆照。生成下一镜的真人写实电影剧照，9:16竖屏："
        "与图1完全相同的过肩机位（越过林晚右肩拍陈恺）、同一张浅原木色方桌、桌面上靠近林晚一侧的那只白色瓷咖啡杯配杯碟"
        "（不许消失、不许变成两只）、画面左侧的落地窗与午后光线全部保持不变；前景右下角林晚的肩背稳坐不动。"
        "只改变陈恺的动作与表情：陈恺从座椅上错愕地半站起身，上身前倾、双手稳稳撑在自己面前的木桌桌沿上，"
        "神情震惊、难以置信地紧盯着前景的林晚。"
        "陈恺穿深灰西装外套、蓝色牛仔衬衫、黑色西裤、黑色皮鞋；林晚穿米白高领针织衫、浅蓝直筒牛仔裤，身上没有任何包。"
        "两人的脸必须分别与图2、图3是同一个人。",
        OUT / 'frame4-v6.png')
elif which == 'f5':
    master = compress(OUT / 'frame2-v6-masterA.png', V2 / 'masterA.jpg')
    gen('wan2.7-image', [master, V2 / 'chenkai-clean.jpg', V2 / 'linwan-clean.jpg'],
        "图1是本场戏定版的过肩镜头画面，图2、图3是两位演员的定妆照。生成最后一镜的真人写实电影剧照，9:16竖屏："
        "沿用图1的拍摄朝向（整排黑色边框落地窗在画面左侧、暖暗色调咖啡馆内景在画面右侧与深处），把机位向后拉成中全景。"
        "画面中景是那张浅原木色方桌：陈恺独自坐在他原来的座位上（隔桌正对镜头方向），双手搭在桌沿，"
        "面朝镜头略偏右、望向林晚离去的方向，神情错愕落寞；他对面林晚的座位空着；木桌面上留着两只同款白色瓷咖啡杯配杯碟。"
        "画面中后景的过道处：林晚右肩拎着一只米白色托特包，背影与侧背朝向画面深处通往玻璃店门的方向大步离去，脚步朝门、不回头。"
        "陈恺穿深灰西装外套、蓝色牛仔衬衫、黑色西裤、黑色皮鞋；林晚穿米白高领针织衫、浅蓝直筒牛仔裤、米白板鞋，本镜拎米白托特包。"
        "两人的脸必须分别与图2、图3是同一个人（林晚为背影时不必露脸）。午后暖金色阳光从左侧落地窗斜射进来。",
        OUT / 'frame5-v6.png')
print('DONE')
