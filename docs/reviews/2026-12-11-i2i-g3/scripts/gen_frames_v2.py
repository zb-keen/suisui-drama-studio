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

HEAD = ("图1是女主角林晚的定妆照，图2是男主角陈恺的定妆照，图3是高档咖啡馆内景，图4是本片第一镜的画面。"
        "生成一张真人写实电影剧照，竖屏。房间朝向必须与图4完全一致：整排落地窗在画面右侧，店门在画面左侧，吧台在画面深处远端，严禁左右翻转房间、严禁从吧台一侧拍摄。"
        "林晚（严格保持图1的长相，长发披肩，米白高领针织衫）坐在靠窗一侧的卡座里；"
        "陈恺（严格保持图2的长相、发型，深灰西装配牛仔衬衫）坐在同一张木桌另一侧的卡座里，与她面对面。")
TAIL = "两人面部必须与各自定妆照是同一个人，午后光线与图4一致。"

SHOTS = {
    2: HEAD + "双人中近景，只取桌面以上：陈恺坐在桌子靠过道一侧的卡座里，身体后仰靠着椅背，神情得意、带着优越感侃侃而谈，一只手在桌面上方随意比划；林晚坐在桌子靠窗一侧安静地听着，神情平静。画面下方是木桌桌沿，不要拍到地面。" + TAIL,
    3: HEAD + "双人中近景：林晚刚把一只白色咖啡杯放回木桌（杯子已在她面前的桌面上），抬眼看向陈恺，神情平静笃定、正开口说话；陈恺仍坐在她对面的卡座里，脸上的得意笑容正在僵住、慢慢收敛。桌上只有这一只咖啡杯，不要出现多余的杯子。" + TAIL,
    4: HEAD + "陈恺正从他自己那一侧的卡座座位上错愕地半站起身、又要坐回去：他的座椅就在他身后，身体刚离开座椅，表情震惊、难以置信；不要让他站在过道里。林晚仍稳稳坐在窗边卡座里，平静地看着他。" + TAIL,
    5: HEAD + "全景：林晚拎着米白色手提包起身离席，正朝画面左侧的店门方向走去；陈恺独自留在窗边的桌旁，仍坐在卡座里，望着她离开的方向，神情错愕落寞；他们那张木桌上留着两只咖啡杯。" + TAIL,
}

only = [int(x) for x in sys.argv[1:]] or None
for n, prompt in SHOTS.items():
    if only and n not in only:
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
