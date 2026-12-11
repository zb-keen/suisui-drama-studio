import sqlite3, json, base64, urllib.request, urllib.error, pathlib, subprocess, sys, time

HOME = pathlib.Path.home() / 'workspace/goals/3d-3d-studio-capability-pipeline'
ROOT = HOME / 'files/suisui-drama-studio'
db = sqlite3.connect(ROOT / 'data/suisui.sqlite3')
api_key, base_url = db.execute("SELECT api_key, base_url FROM ai_service_configs WHERE id=2").fetchone()
url = base_url.rstrip('/') + '/api/v1/services/aigc/multimodal-generation/generation'

def b64(p):
    return "data:image/jpeg;base64," + base64.b64encode(pathlib.Path(p).read_bytes()).decode()

imgs = HOME / 'hidden_files/probe-imgs'
# NOTE: frame1 reference deliberately dropped for shots 2-4: its composition
# (man standing at left, woman seated at right) was overriding the prompts.
base_refs = [imgs / 'ref1.jpg', imgs / 'ref2.jpg', imgs / 'ref3.jpg']

HEAD = ("图1是女主角林晚的定妆照，图2是男主角陈恺的定妆照，图3是高档咖啡馆内景（落地窗沿着一侧，窗边成排的木桌与卡座）。"
        "生成一张真人写实电影剧照，竖屏，中近景双人镜头：画面里只有一张木桌，陈恺与林晚隔着这张桌子面对面坐着，"
        "画面左侧是陈恺、右侧是林晚，林晚身后就是落地窗，陈恺身后是店内过道与吧台。"
        "陈恺（严格保持图2的长相、发型，深灰西装配牛仔衬衫），林晚（严格保持图1的长相，长发披肩，米白高领针织衫）。"
        "画面只取桌面到两人腰部以上，不要拍到地面。")
TAIL = "两人面部必须与各自定妆照是同一个人，午后光线。"

SHOTS = {
    2: HEAD + "陈恺坐在桌边，身体后仰靠着椅背，神情得意、带着优越感侃侃而谈，一只手在桌面上方随意比划；林晚坐在他对面安静地听着，神情平静。两人必须都坐着，不要让任何人站立。" + TAIL,
    3: HEAD + "林晚刚把一只白色咖啡杯放回桌面（杯子在她面前的桌面上），抬眼看向陈恺，正平静笃定地开口说话；陈恺坐在她对面，脸上的得意笑容正在僵住、慢慢收敛。桌上只有这一只咖啡杯。两人必须都坐着，不要让任何人站立。" + TAIL,
    4: HEAD + "陈恺正从他坐着的座位上错愕地半站起身：臀部刚离开座椅、上身前倾、双手撑在桌沿，座椅就在他身后，表情震惊、难以置信；林晚仍稳稳坐在他对面，平静地看着他。" + TAIL,
}

only = [int(x) for x in sys.argv[1:]] or None
for n, prompt in SHOTS.items():
    if only and n not in only:
        continue
    dest = HOME / f'files/pilot-g1/frame{n}-wan27.png'
    if dest.exists():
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
