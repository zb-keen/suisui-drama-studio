import sqlite3, json, base64, urllib.request, urllib.error, pathlib, subprocess, sys, time

HOME = pathlib.Path.home() / 'workspace/goals/3d-3d-studio-capability-pipeline'
ROOT = HOME / 'files/suisui-drama-studio'
db = sqlite3.connect(ROOT / 'data/suisui.sqlite3')
api_key, base_url = db.execute("SELECT api_key, base_url FROM ai_service_configs WHERE id=2").fetchone()
url = base_url.rstrip('/') + '/api/v1/services/aigc/multimodal-generation/generation'

def b64(p):
    return "data:image/jpeg;base64," + base64.b64encode(pathlib.Path(p).read_bytes()).decode()

imgs = HOME / 'hidden_files/probe-imgs'
base_refs = [imgs / 'ref1.jpg', imgs / 'ref2.jpg', imgs / 'ref3.jpg', imgs / 'frame1.jpg']

HEAD = "图1是女主角林晚的定妆照，图2是男主角陈恺的定妆照，图3是高档咖啡馆内景，图4是本片第一镜的画面（同一间店、同一时刻）。生成一张真人写实电影剧照，竖屏。"
TAIL = "场景必须与图4是同一家店、同样的木桌卡座与午后光线。两人面部必须与各自定妆照是同一个人。"

SHOTS = {
    2: HEAD + "双人中近景，画面只取桌面以上：画面下方是木桌的桌沿，林晚与陈恺隔着桌子面对面坐着交谈，镜头裁到两人的腰部以上，不要拍到椅子和地面。陈恺（严格保持图2的长相、发型，深灰西装配牛仔衬衫）上身后仰，神情得意、带着优越感侃侃而谈，一只手在桌面上方随意比划；林晚（严格保持图1的长相，长发披肩，米白高领针织衫）坐在桌子对面安静地听着，神情平静。背景是图4同款的落地窗与吧台，午后光线。" + TAIL,
    3: HEAD + "双人中近景：承接上一镜，陈恺（严格保持图2的长相，深灰西装配牛仔衬衫）全程坐在画面左侧的卡座里面对林晚，绝对不要站立、不要走动，他脸上的得意笑容正在僵住、慢慢收敛。林晚（严格保持图1的长相，长发披肩，米白高领针织衫）坐在画面右侧他的对面，刚把一只白色咖啡杯放回木桌（杯子已在桌面上），抬眼看着他，神情平静笃定、正开口说话。" + TAIL,
    4: HEAD + "陈恺（严格保持图2的长相，深灰西装配牛仔衬衫）错愕地半站起身又正要坐回去，身体刚离开座椅，表情震惊、难以置信；林晚（严格保持图1的长相，长发披肩，米白高领针织衫）仍稳稳坐着，平静地看着他。" + TAIL,
    5: HEAD + "林晚（严格保持图1的长相，长发披肩，米白高领针织衫，拎着米白色手提包）起身离席、正往店门口走；陈恺（严格保持图2的长相，深灰西装配牛仔衬衫）独自坐在卡座里，望着她离开的方向，神情错愕落寞；木桌上留着两只咖啡杯。" + TAIL,
}

only = int(sys.argv[1]) if len(sys.argv) > 1 else None
for n, prompt in SHOTS.items():
    if only and n != only:
        continue
    dest = HOME / f'files/pilot-g1/frame{n}-wan27.png'
    if dest.exists():
        try:
            from PIL import Image
            Image.open(dest).load()
            print(f'shot {n}: already valid, skip')
            continue
        except Exception:
            dest.unlink()
    content = [{"image": b64(p)} for p in base_refs] + [{"text": prompt}]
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
            print(f'shot {n}: HTTP {e.code}', e.read()[:300])
            break
        except Exception as e:
            print(f'shot {n}: attempt {attempt} conn error: {type(e).__name__}')
            time.sleep(10)
    if out is None:
        print(f'shot {n}: FAILED after retries')
        continue
    print(f'shot {n}: code={out.get("code")} usage={out.get("usage")}')
    img_url = None
    for ch in (out.get('output') or {}).get('choices') or []:
        for part in (ch.get('message') or {}).get('content') or []:
            if part.get('type') == 'image':
                img_url = part.get('image')
    if not img_url:
        print(f'shot {n}: NO IMAGE')
        continue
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
    print(f'shot {n}: {"SAVED " + str(dest.stat().st_size) if ok else "DOWNLOAD FAILED"}')
print('DONE')
