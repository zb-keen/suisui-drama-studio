import sqlite3, json, base64, urllib.request, urllib.error, pathlib, subprocess, time

HOME = pathlib.Path.home() / 'workspace/goals/3d-3d-studio-capability-pipeline'
ROOT = HOME / 'files/suisui-drama-studio'
db = sqlite3.connect(ROOT / 'data/suisui.sqlite3')
api_key, base_url = db.execute("SELECT api_key, base_url FROM ai_service_configs WHERE id=2").fetchone()
url = base_url.rstrip('/') + '/api/v1/services/aigc/multimodal-generation/generation'

def b64(p):
    return "data:image/jpeg;base64," + base64.b64encode(pathlib.Path(p).read_bytes()).decode()

imgs = HOME / 'hidden_files/probe-imgs'
refs = [imgs / 'ref1.jpg', imgs / 'ref2.jpg', imgs / 'ref3.jpg', imgs / 'frame1.jpg']

PROMPT = ("图1是女主角林晚的定妆照，图2是男主角陈恺的定妆照，图3是高档咖啡馆内景，图4是本片第一镜的画面。"
          "生成一张真人写实电影剧照，竖屏全景，房间朝向与图4完全一致：整排落地窗在画面右侧，店门在画面左侧，吧台在画面深处远端。"
          "林晚（严格保持图1的长相，长发披肩，米白高领针织衫）拎着米白色手提包，正朝画面左侧的店门方向走去。"
          "陈恺（严格保持图2的长相、发型，深灰西装配牛仔衬衫）独自留在窗边的那张桌子旁：他坐在桌子靠过道一侧的木椅上——就是图4里林晚正对面的那个空位——身体面朝落地窗，扭头望着林晚离开的方向，神情错愕落寞；"
          "不要让他坐在窗边的卡座长椅上，窗边那个座位现在空着。桌上留着两只咖啡杯。"
          "两人面部必须与各自定妆照是同一个人，午后光线与图4一致。")

dest = HOME / 'files/pilot-g1/frame5-wan27.png'
if dest.exists():
    dest.unlink()
content = [{"image": b64(p)} for p in refs] + [{"text": PROMPT}]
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
