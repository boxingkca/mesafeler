#!/usr/bin/env python3
"""Mesafeler uçtan uca testi (Playwright + Chromium).

Çalıştırma:
    pip install playwright && playwright install chromium
    python3 -m http.server 8777 &
    python3 tests/e2e.py            # ya da BASE_URL=https://... python3 tests/e2e.py

Harita karoları, Nominatim ve Valhalla istekleri sahte yanıtlarla taklit edilir;
test ağdan bağımsızdır ve her çalıştırmada aynı sonucu verir.
"""
import base64
import json
import os
import sys

from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE_URL", "http://localhost:8777/")
PNG_1PX = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)

failures = []
passed = 0


def check(name, cond, detail=""):
    global passed
    if cond:
        passed += 1
        print(f"  ok    {name}")
    else:
        failures.append(name)
        print(f"  FAIL  {name}  {detail}")


def enc_poly(coords, precision=6):
    """Valhalla'nın döndürdüğü biçimde polyline kodlar (sahte yanıt için)."""
    factor = 10 ** precision
    out, plat, plng = "", 0, 0

    def e(n):
        n = ~(n << 1) if n < 0 else n << 1
        s = ""
        while n >= 0x20:
            s += chr((0x20 | (n & 0x1F)) + 63)
            n >>= 5
        return s + chr(n + 63)

    for lat, lng in coords:
        a, b = round(lat * factor), round(lng * factor)
        out += e(a - plat) + e(b - plng)
        plat, plng = a, b
    return out


def new_context(browser, **kw):
    ctx = browser.new_context(**kw)
    # Harita karoları: ağa çıkma, saydam 1x1 PNG dön
    ctx.route(
        "**/*",
        lambda r: r.fulfill(status=200, content_type="image/png", body=PNG_1PX)
        if any(h in r.request.url for h in ("tile.openstreetmap.org", "cartocdn.com", "arcgisonline.com"))
        else r.continue_(),
    )
    return ctx


def open_app(ctx, suffix=""):
    pg = ctx.new_page()
    pg.errors = []
    pg.on("pageerror", lambda e: pg.errors.append(str(e)))
    pg.goto(BASE + suffix)
    pg.wait_for_selector(".leaflet-container")
    return pg


def click_map(pg, pts):
    box = pg.locator("#map").bounding_box()
    for dx, dy in pts:
        pg.mouse.click(box["x"] + dx, box["y"] + dy)


def capture_share_hash(pg):
    pg.evaluate("window.__u=null; navigator.clipboard.writeText=async(u)=>{window.__u=u}")
    pg.click("#shareBtn")
    return "#" + pg.evaluate("window.__u").split("#", 1)[1]


def appears(pg, sel, text):
    try:
        pg.wait_for_function("([s,t])=>document.querySelector(s).textContent.includes(t)", arg=[sel, text], timeout=3000)
        return True
    except Exception:
        return False


def is_on(pg, sel):
    return pg.evaluate("s=>document.querySelector(s).classList.contains('on')", sel)


def total_km(pg):
    v = float(pg.inner_text("#distVal").replace(",", "."))
    return v * (1000 if pg.inner_text("#distUnit") == "km" else 1)


with sync_playwright() as p:
    browser = p.chromium.launch()

    # ---------------------------------------------------------------- temel
    print("Temel ölçüm")
    ctx = new_context(browser, viewport={"width": 1280, "height": 800}, accept_downloads=True)
    pg = open_app(ctx)
    click_map(pg, [(600, 300), (760, 340), (840, 460), (980, 420)])
    check("4 marker eklendi", pg.locator(".numico").count() == 4)
    check("3 bölüm satırı listelendi", pg.locator("button.seg").count() == 3)
    r1 = total_km(pg)
    check("toplam mesafe pozitif", r1 > 0, f"({r1})")
    check("süre tahmini yazıldı", "dk" in pg.inner_text("#durVal"))

    pg.click("#undoBtn")
    check("geri al bir marker siler", pg.locator(".numico").count() == 3)
    click_map(pg, [(980, 420)])

    # ---------------------------------------------------------- karşılaştırma
    print("Rota karşılaştırma")
    pg.click("#addRoute")
    click_map(pg, [(600, 300), (700, 520), (980, 420)])
    check("iki rota listede", pg.locator(".rrow").count() == 2)
    meta = " | ".join(pg.locator(".rmeta").all_inner_texts()).replace("\n", " ")
    check("en kısa rota işaretlendi", "en kısa" in meta, meta)
    check("diğer rota için fark yazıldı", "+" in meta and "%" in meta, meta)

    pg.locator(".rrow").first.click(position={"x": 120, "y": 10})
    check("satıra tıklayınca rota aktif olur", "1" in pg.inner_text("#actName"))

    # ----------------------------------------------------------------- GPX
    print("GPX")
    with pg.expect_download() as d:
        pg.click("#gpxBtn")
    gpx = open(d.value.path(), encoding="utf-8").read()
    check("GPX geçerli XML başlığı", gpx.startswith("<?xml") and "<gpx" in gpx)
    check("GPX nokta sayısı marker sayısına eşit", gpx.count("<trkpt") == 4 and gpx.count("<wpt") == 4)

    # ------------------------------------------------------------ yola oturt
    print("Yola oturt")
    snap_calls = []

    def valhalla_ok(route):
        body = json.loads(route.request.post_data)
        snap_calls.append(len(body["locations"]))
        shape = enc_poly([(l["lat"], l["lon"]) for l in body["locations"]])
        legs = [{"shape": shape, "summary": {"length": 0.5}} for _ in range(len(body["locations"]) - 1)]
        route.fulfill(
            status=200, content_type="application/json",
            headers={"access-control-allow-origin": "*"},
            body=json.dumps({"trip": {"legs": legs, "summary": {"length": 0.5 * len(legs)}}}),
        )

    ctx.route("**/valhalla1.openstreetmap.de/**", valhalla_ok)
    pg.click("#snap")
    pg.wait_for_function("document.querySelector('#ptCount').textContent.includes('yola oturtuldu')", timeout=5000)
    check("sunucuya tüm noktalar gönderildi", snap_calls and snap_calls[-1] == 4, str(snap_calls))
    check("toplam sunucunun verdiği uzunluğa eşit (1,50 km)", pg.inner_text("#distVal") == "1,50", pg.inner_text("#distVal"))

    # sunucu hatasında düz çizgiye düşmeli
    ctx.unroute("**/valhalla1.openstreetmap.de/**")
    ctx.route("**/valhalla1.openstreetmap.de/**", lambda r: r.abort())
    click_map(pg, [(1000, 380)])
    check("sunucu hatasında düz çizgiye düşülür ve bu yazılır", appears(pg, "#ptCount", "oturtulamadı"))
    check("sunucu hatası yola oturt tercihini kapatmaz", is_on(pg, "#snap"))
    check("hata sonrası mesafe yine hesaplanır", total_km(pg) > 0)

    # bağlantı gelince kullanıcı bir şey yapmadan yeniden denenir
    ctx.unroute("**/valhalla1.openstreetmap.de/**")
    ctx.route("**/valhalla1.openstreetmap.de/**", valhalla_ok)
    pg.evaluate("dispatchEvent(new Event('online'))")
    check("bağlantı gelince yola oturtma kendiliğinden yenilenir", appears(pg, "#ptCount", "yola oturtuldu"))

    # servis yanıt veriyor ama yol yok (400): bağlantı hatası gibi anlatılmaz, boşuna yeniden denenmez
    noway = new_context(browser, viewport={"width": 1280, "height": 800})
    refused = []

    def valhalla_400(route):
        refused.append(1)
        route.fulfill(status=400, content_type="application/json", headers={"access-control-allow-origin": "*"},
                      body='{"error_code":154,"status_code":400}')

    noway.route("**/valhalla1.openstreetmap.de/**", valhalla_400)
    np = open_app(noway)
    click_map(np, [(600, 300), (760, 340)])
    np.click("#snap")
    check("yol bulunamazsa nedeni doğru yazılır", appears(np, "#ptCount", "Yürüyüş yolu yok"), np.inner_text("#ptCount"))
    np.evaluate("dispatchEvent(new Event('online'))")
    np.wait_for_timeout(300)
    check("yol yoksa aynı istek yinelenmez", len(refused) == 1, str(len(refused)))
    noway.close()

    # yanıt yoldayken rota değişirse geç gelen yanıt silinen rotayı geri getirmemeli
    late = new_context(browser, viewport={"width": 1280, "height": 800})
    held = []
    late.route("**/valhalla1.openstreetmap.de/**", lambda r: held.append(r))
    for btn, left in (("#clearBtn", 0), ("#undoBtn", 1)):
        lp = open_app(late)
        lp.evaluate("localStorage.clear(); routes.slice().forEach(r=>delRoute(r.id))")
        click_map(lp, [(600, 300), (760, 340)])
        held.clear()
        lp.click("#snap")
        for _ in range(50):
            if held:
                break
            lp.wait_for_timeout(50)
        lp.click(btn)
        valhalla_ok(held[0])
        lp.wait_for_timeout(300)
        check(f"geç gelen yol yanıtı yok sayılır ({btn}, {left} nokta)",
              lp.locator(".numico").count() == left and total_km(lp) == 0, lp.inner_text("#distVal"))
        lp.close()

    # -------------------------------------------------------------- geri al
    print("Geri al")
    uctx = new_context(browser, viewport={"width": 1280, "height": 800})
    up = open_app(uctx)
    pts_js = "JSON.stringify(routes.map(r=>[r.name,r.color,r.pts]))"
    click_map(up, [(600, 300), (760, 340), (840, 460)])
    before = up.evaluate(pts_js)
    up.click("#clearBtn")
    check("temizle noktaları siler", up.locator(".numico").count() == 0)
    if up.is_enabled("#undoBtn"):
        up.click("#undoBtn")
    check("temizle geri alınır", up.evaluate(pts_js) == before)

    box = up.locator(".numico").nth(1).bounding_box()
    up.mouse.move(box["x"] + 11, box["y"] + 11)
    up.mouse.down()
    up.mouse.move(box["x"] + 80, box["y"] + 90, steps=6)
    up.mouse.up()
    moved = up.evaluate(pts_js) != before
    up.click("#undoBtn")
    check("sürükleme geri alınır", moved and up.evaluate(pts_js) == before)

    up.click("#addRoute")
    click_map(up, [(600, 500), (700, 520)])
    both = up.evaluate(pts_js)
    up.locator(".rrow .rx").first.click()
    check("rota silinir", up.locator(".rrow").count() == 1)
    up.click("#undoBtn")
    check("rota silme geri alınır (yeri, adı, rengi aynı)", up.evaluate(pts_js) == both)
    for _ in range(3):
        up.click("#undoBtn")
    check("eklenen rota da sırayla geri alınır", up.evaluate(pts_js) == before)

    up.locator(".rrow .rx").first.click()
    up.click("#undoBtn") if up.is_enabled("#undoBtn") else None
    check("tek rota silinip geri alınınca boş rota kalmaz", up.evaluate(pts_js) == before)

    up.goto(BASE)
    up.wait_for_selector(".leaflet-container")
    up.click("#undoBtn")
    check("yenilemeden sonra geri al son noktayı siler", up.locator(".numico").count() == 2)

    up.fill("#q", "Moda")
    up.press("#q", "ControlOrMeta+z")
    check("arama kutusunda geri al rotaya dokunmaz", up.locator(".numico").count() == 2)
    up.press("#q", "Escape")
    up.evaluate("document.activeElement.blur()")
    up.keyboard.press("ControlOrMeta+z")
    check("kutu dışında kısayol noktayı siler", up.locator(".numico").count() == 1)

    up.click("#addRoute")
    up.click("#addRoute")
    up.locator(".rrow .rx").nth(1).click()
    up.click("#addRoute")
    nc = json.loads(up.evaluate("JSON.stringify(routes.map(r=>[r.name,r.color]))"))
    check("sil + yeni sonrası ad ve renk tekrarlanmaz",
          len({n for n, _ in nc}) == 3 and len({c for _, c in nc}) == 3, str(nc))

    # ------------------------------------------------- harita üstünde düzenleme
    print("Harita üstünde düzenleme")
    ectx = new_context(browser, viewport={"width": 1280, "height": 800})
    ep = open_app(ectx)
    count = "active().pts.length"
    click_map(ep, [(600, 300), (900, 300), (900, 600)])
    labels = ep.locator(".leg").all_inner_texts()
    segs = ep.locator("button.seg .d").all_inner_texts()
    check("bölüm uzunlukları çizginin üstünde yazar", labels == segs and len(labels) == 2, f"{labels} {segs}")

    def drag(pg_, loc, dx, dy):
        b_ = loc.bounding_box()
        x, y = b_["x"] + b_["width"] / 2, b_["y"] + b_["height"] / 2
        pg_.mouse.move(x, y)
        pg_.mouse.down()
        pg_.mouse.move(x + dx, y + dy, steps=6)
        pg_.mouse.up()

    ends = ep.evaluate("JSON.stringify([active().pts[0],active().pts[1],active().pts[2]])")
    drag(ep, ep.locator(".leg").first, 0, -100)
    check("etiketi sürüklemek araya nokta ekler", ep.evaluate(count) == 4 and
          ep.evaluate("JSON.stringify([active().pts[0],active().pts[2],active().pts[3]])") == ends)
    ep.click("#undoBtn")
    check("araya ekleme geri alınır", ep.evaluate("JSON.stringify(active().pts)") == ends)
    ep.locator(".leg").first.click()
    check("etikete tıklamak ortaya nokta ekler", ep.evaluate(count) == 4)
    ep.locator(".numico").nth(1).click()
    ep.get_by_role("button", name="Noktayı sil").last.click()
    check("noktaya tıklayıp yalnız o nokta silinir", ep.evaluate("JSON.stringify(active().pts)") == ends)
    ep.locator(".numico").nth(0).click()
    ep.get_by_role("button", name="Sonrasına nokta ekle").last.click()
    check("nokta menüsünden sonrasına nokta eklenir", ep.evaluate(count) == 4)
    ep.click("#undoBtn")

    ep.wait_for_timeout(400)
    ep.locator(".numico").nth(0).click()
    click_map(ep, [(700, 650)])
    check("nokta menüsü açıkken haritaya tıklamak nokta eklemez", ep.evaluate(count) == 3)
    ep.click("#layerBtn")
    click_map(ep, [(700, 650)])
    check("katman menüsü açıkken haritaya tıklamak nokta eklemez", ep.evaluate(count) == 3 and not ep.is_visible("#layers"))
    z0 = ep.evaluate("map.getZoom()")
    ep.mouse.dblclick(700, 650)
    ep.wait_for_timeout(300)
    check("çift tıklama tek nokta ekler, haritayı oynatmaz", ep.evaluate(count) == 4 and ep.evaluate("map.getZoom()") == z0
          and ep.locator(".pop").count() == 0)

    ep.click("#addRoute")
    click_map(ep, [(600, 300), (750, 300)])  # ilki öbür rotanın 1. noktasının tam üstünde
    check("başka rotanın noktası tıklamayı engellemez", ep.evaluate(count) == 2)
    ratio = ep.evaluate("routeTotal(routes[1])/routeTotal(routes[0])")
    w = ep.locator(".bar").evaluate_all("els=>els.map(e=>e.getBoundingClientRect().width)")
    check("hat şemaları aynı ölçekte çizilir", abs(w[1] / w[0] - ratio) < 0.01, f"{w} {ratio}")

    ep.focus(".rgo")
    ep.keyboard.press("Enter")
    check("rota klavyeyle seçilir, odak kaybolmaz", ep.inner_text("#actName") == "Rota 1" and
          ep.evaluate("document.activeElement.className") == "rgo")
    ep.route("**/valhalla1.openstreetmap.de/**", valhalla_ok)
    ep.focus("#snap")
    ep.keyboard.press("Space")
    check("yola oturt klavyeyle açılır", ep.get_attribute("#snap", "aria-checked") == "true")

    octx = new_context(browser, viewport={"width": 1280, "height": 800})
    octx.add_init_script("""localStorage.setItem('ym_state_v1',JSON.stringify({v:1,pace:5,base:'detay',
        r:[{n:'Eski',c:'#ffb020',s:false,p:[{lat:41,lng:29},{lat:41.001,lng:29.001}]}]}))""")
    op = open_app(octx)
    check("1.0.x kaydı açılır, rengi yeni palete taşınır",
          op.evaluate("[routes[0].name,routes[0].pts.length,routes[0].color].join()") == "Eski,2,#d81e2c")

    # ------------------------------------------------------------------ arama
    print("Arama")
    nominatim = []

    def nominatim_mock(route):
        nominatim.append(route.request.url)
        route.fulfill(
            status=200, content_type="application/json",
            headers={"access-control-allow-origin": "*"},
            body=json.dumps([{
                "name": "Moda Giyim", "display_name": "Moda Giyim, Eminönü, İstanbul, Türkiye",
                "lat": "41.01", "lon": "28.97",
            }] + [{
                "name": "Moda", "display_name": "Moda, Kadıköy, İstanbul, Türkiye",
                "lat": "40.9784", "lon": "29.0252",
                "boundingbox": ["40.972", "40.985", "29.018", "29.032"],
            }] * 3 + [{
                "name": "Moda", "display_name": "Moda, Merkez, Bolu, Türkiye",
                "lat": "40.73", "lon": "31.6",
            }]),
        )

    ctx.route("**/nominatim.openstreetmap.org/**", nominatim_mock)
    pg.fill("#q", "Moda")
    pg.wait_for_timeout(1500)
    check("yazarken otomatik arama YAPILMAZ (Nominatim politikası)", len(nominatim) == 0, str(len(nominatim)))
    pg.press("#q", "Enter")
    pg.wait_for_selector(".res:not(.msg)", timeout=5000)
    check("Enter ile arama yapıldı", len(nominatim) == 1)
    check("Türkiye ile sınırlandırıldı", "countrycodes=tr" in nominatim[0])
    check("aynı caddenin parçaları tek satırda toplanır", pg.locator(".res").count() == 3, str(pg.locator(".res").count()))
    check("adı birebir uyan yer dükkândan önce gelir", "Kadıköy" in pg.locator(".res").first.inner_text(), pg.locator(".res").first.inner_text())
    pg.click(".res:not(.msg) >> nth=0")
    pg.wait_for_timeout(500)
    lat = pg.evaluate("map.getCenter().lat")
    check("sonuç seçilince harita oraya gider", abs(lat - 40.978) < 0.05, str(lat))

    # ---------------------------------------------------------- kalıcılık
    print("Kalıcılık")
    ctx2 = new_context(browser, viewport={"width": 1280, "height": 800})
    pg2 = open_app(ctx2)
    click_map(pg2, [(600, 300), (760, 340), (840, 460)])
    pg2.goto(BASE)  # 300 ms yazma gecikmesini beklemeden hemen yenile
    pg2.wait_for_selector(".leaflet-container")
    check("hızlı yenilemede son düzenleme kaybolmaz", pg2.locator(".numico").count() == 3)
    pg2.click("#addRoute")
    pg2.evaluate("map.setView([39.92,32.85],13,{animate:false})")
    pg2.goto(BASE)
    pg2.wait_for_selector(".leaflet-container")
    view = pg2.evaluate("[map.getCenter().lat, map.getCenter().lng, map.getZoom()]")
    check("harita kaldığı yerden açılır", abs(view[0] - 39.92) < 0.01 and abs(view[1] - 32.85) < 0.01 and view[2] == 13, str(view))
    check("aktif rota yenilemeden sonra da aktif", pg2.inner_text("#actName") == "Rota 2", pg2.inner_text("#actName"))
    pg2.locator(".rrow.active .rx").click()  # sonraki adımlar tek rotayla sürer
    pg2.locator(".rrow .rgo").first.click(position={"x": 120, "y": 45})
    old_ctx = new_context(browser, viewport={"width": 1280, "height": 800})
    old_ctx.add_init_script("localStorage.setItem('ym_state_v1',JSON.stringify({v:1,pace:5,r:[{n:'Ankara',c:'#ffb020',s:false,p:[{lat:39.92,lng:32.85},{lat:39.93,lng:32.86}]}]}))")
    op = open_app(old_ctx)
    op.wait_for_timeout(400)
    check("görünümü saklamayan eski kayıtta harita rotaya gider", op.evaluate("map.getBounds().contains([39.925,32.855])"))
    # uzun sürede süre yazısı "Geri al" düğmesinin altında kalmamalı
    for w in (1280, 375):
        op.set_viewport_size({"width": w, "height": 800})
        op.evaluate("routes[0].pts=[{lat:39.92,lng:32.85},{lat:41.2,lng:33.1}]; renderAll()")
        d, u = op.locator("#durVal").bounding_box(), op.locator("#undoBtn").bounding_box()
        apart = d["x"] + d["width"] <= u["x"] or d["y"] + d["height"] <= u["y"] or d["y"] >= u["y"] + u["height"]
        check(f"uzun süre yazısı düğmeyle çakışmaz ({w} px)", apart, f"{d} {u}")
    old_ctx.close()
    pg2.click("#layerBtn")
    pg2.click(".pill[data-k=uydu]")
    pg2.goto(BASE)
    pg2.wait_for_selector(".leaflet-container")
    check("harita katmanı seçimi kaydedilir", pg2.evaluate("document.querySelector('.pill[data-k=uydu]').classList.contains('on')"))

    # -------------------------------------------------------------- paylaşım
    print("Paylaşım")
    ctx3 = new_context(browser, viewport={"width": 1280, "height": 800})
    src = open_app(ctx3)
    click_map(src, [(500, 250), (700, 250), (700, 450), (500, 450)])
    h = capture_share_hash(src)
    check("paylaşım bağlantısı üretildi", h.startswith("#s=") and len(h) > 20)

    pg2.goto(BASE + h)
    pg2.wait_for_selector(".leaflet-container")
    names = pg2.locator(".rrow input").evaluate_all("els=>els.map(e=>e.value)")
    check("kendi rota KORUNDU, paylaşılan YANINA eklendi", len(names) == 2 and any("paylaşılan" in n for n in names), str(names))
    check("adres çubuğundaki hash temizlendi", pg2.evaluate("location.hash") == "")

    pg2.goto(BASE + h)
    pg2.wait_for_selector(".leaflet-container")
    check("aynı link tekrar açılınca rota çoğalmaz", pg2.locator(".rrow").count() == 2)

    pg2.evaluate("location.hash=%s" % json.dumps(h.replace("#", "")))  # açıkken yapıştırma
    pg2.wait_for_timeout(300)
    check("uygulama açıkken link yapıştırmak çalışır (çoğalmadan)", pg2.locator(".rrow").count() == 2)

    fresh = open_app(new_context(browser, viewport={"width": 1280, "height": 800}), h)
    check("yeni ziyaretçi paylaşılan rotayı görür", fresh.locator(".rrow").count() == 1 and total_km(fresh) > 0)

    # ---------------------------------------------------------------- mobil
    print("Mobil")
    mctx = new_context(browser, viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
    mob = open_app(mctx, h)
    mob.wait_for_timeout(500)
    zoom = mob.evaluate("map.getZoom()")
    check("dar ekranda sığdırma dünya ölçeğine kaçmaz", zoom >= 11, f"zoom={zoom}")
    collapsed = "document.querySelector('#panel').classList.contains('collapsed')"
    check("telefonda harita önce gelir, panel katlı açılır", mob.evaluate(collapsed) and mob.is_visible("#distVal") and mob.is_visible("#undoBtn"))
    mob.tap("#collapseBtn")
    check("tutamağa dokununca panel açılır", not mob.evaluate(collapsed) and mob.is_visible("#shareBtn"))
    ph = mob.evaluate("document.querySelector('#panel').offsetHeight")
    check("panel ekranın %60'ından fazlasını kaplamaz", ph <= 844 * 0.6, f"{ph}px")
    mob.touchscreen.tap(120, 220)
    mob.wait_for_timeout(300)
    check("haritaya dokununca panel katlanır", mob.evaluate("document.querySelector('#panel').classList.contains('collapsed')"))

    # ------------------------------------------------------ harita katmanları
    print("Harita katmanları")

    def tile_urls_for(cfg_key):
        c = new_context(browser, viewport={"width": 1280, "height": 800})
        if cfg_key:
            c.route("**/assets/js/config.js*", lambda r: r.fulfill(
                status=200, content_type="application/javascript",
                body='window.MESAFELER_CONFIG={cartoKey:"%s"};' % cfg_key))
        pgx = c.new_page()
        urls = []
        pgx.on("request", lambda rq: urls.append(rq.url))
        pgx.goto(BASE)
        pgx.wait_for_selector(".leaflet-container")
        for k in ("renkli", "acik", "koyu", "uydu", "detay"):
            pgx.click("#layerBtn")
            pgx.click(".pill[data-k=%s]" % k)
            pgx.wait_for_timeout(250)
        return urls

    nokey = tile_urls_for(None)
    check("anahtar yokken CARTO'ya hiç istek gitmez (filigran çıkmaz)",
          not any("cartocdn.com" in u for u in nokey))
    check("anahtar yokken Renkli Esri'den, Açık ve Koyu keskin OSM karolarından gelir",
          any("World_Street_Map" in u for u in nokey) and not any("Gray_Base" in u for u in nokey)
          and any("tile.openstreetmap.org" in u for u in nokey))

    withkey = tile_urls_for("TESTKEY123")
    carto = [u for u in withkey if "cartocdn.com" in u]
    check("anahtar girilince CARTO katmanları kullanılır", len(carto) > 0)
    check("her CARTO isteği anahtarı taşır", carto and all("key=TESTKEY123" in u for u in carto),
          str([u for u in carto if "key=TESTKEY123" not in u][:2]))

    # ------------------------------------------------- önbellek sürümleme
    print("Önbellek")
    vctx = new_context(browser, viewport={"width": 1280, "height": 800})
    vpg = open_app(vctx)
    tag = vpg.text_content("#version").strip()
    srcs = vpg.evaluate(
        "[...document.querySelectorAll('script[src],link[rel=stylesheet]')].map(e=>e.src||e.href)"
        ".filter(u=>u.includes('/assets/'))")
    check("assets/ dosyalarının hepsi ?v=<sürüm> taşır (eski önbellek kodu çalışmasın)",
          srcs and all(u.endswith("?v=" + tag) for u in srcs), f"tag={tag} {srcs}")

    # ------------------------------------------------- arama deneyimi + dar pencere
    print("Arama deneyimi ve dar pencere")
    sctx = new_context(browser, viewport={"width": 493, "height": 1041})  # 480 px eşiğinin hemen üstü
    hits = []

    def nom(route):
        hits.append(route.request.url)
        route.fulfill(status=200, content_type="application/json",
                      headers={"access-control-allow-origin": "*"},
                      body=json.dumps([{"name": "Moda", "display_name": "Moda, Kadıköy, İstanbul",
                                        "lat": "40.9811", "lon": "29.0254",
                                        "boundingbox": ["40.9711", "40.9911", "29.0154", "29.0354"]}]))
    sctx.route("**/nominatim.openstreetmap.org/**", nom)
    sp = open_app(sctx)
    sp.click("#collapseBtn")
    sp.fill("#q", "Moda Kadıköy")
    sp.wait_for_selector(".res.hint", timeout=3000)
    check("yazarken ipucu satırı çıkar", "ara" in sp.inner_text(".res.hint"))
    sp.wait_for_timeout(1200)
    check("ipucu satırı sunucuya istek atmaz", len(hits) == 0)
    sp.click(".res.hint")
    sp.wait_for_selector(".res:not(.msg)", timeout=5000)
    check("ipucu satırına dokununca arama yapılır", len(hits) == 1)
    sp.click(".res:not(.msg)")
    sp.wait_for_timeout(600)
    z = sp.evaluate("map.getZoom()"); lat = sp.evaluate("map.getCenter().lat")
    check("493 px pencerede sonuç mahalle ölçeğinde gösterilir (ilçeye kaçmaz)", z >= 13, f"zoom={z}")
    check("harita doğru yere gider", abs(lat - 40.981) < 0.03, f"lat={lat}")
    check("dar pencerede panel katlanır", sp.evaluate("document.querySelector('#panel').classList.contains('collapsed')"))

    sctx2 = new_context(browser, viewport={"width": 493, "height": 1041})
    sctx2.route("**/nominatim.openstreetmap.org/**", lambda r: r.fulfill(status=429, body="Too Many Requests"))
    sp2 = open_app(sctx2)
    sp2.fill("#q", "Moda"); sp2.press("#q", "Enter")
    sp2.wait_for_selector(".res.msg", timeout=5000)
    try:
        sp2.wait_for_function("document.querySelector('.res.msg').textContent.includes('yanıt vermiyor')", timeout=5000)
        shown = True
    except Exception:
        shown = False
    check("arama servisi hata verirse açıklayıcı mesaj görünür", shown)

    fitctx = new_context(browser, viewport={"width": 493, "height": 1041})
    fp = open_app(fitctx, h)
    fp.wait_for_timeout(500)
    check("493 px pencerede paylaşılan rota dünya ölçeğine kaçmaz", fp.evaluate("map.getZoom()") >= 11,
          str(fp.evaluate("map.getZoom()")))

    # ------------------------------------------------------------ güvenlik
    print("Güvenlik")
    import base64
    EVIL_NAME = '<img src=x onerror="window.__pwned=1">'
    EVIL_COLOR = 'red;"><img src=x onerror="window.__pwned=2">'
    payload = {"v": 1, "r": [{"n": __import__("urllib.parse").parse.quote(EVIL_NAME, safe=""), "c": EVIL_COLOR, "s": 0,
                              "p": enc_poly([(41.0, 29.0), (41.001, 29.001)], 5)}]}
    evil_hash = "#s=" + base64.b64encode(json.dumps(payload).encode()).decode()
    xctx = new_context(browser, viewport={"width": 1280, "height": 800})
    xp = open_app(xctx, evil_hash)
    xp.wait_for_timeout(1000)
    check("zararlı paylaşım linki kod çalıştıramaz", xp.evaluate("window.__pwned") is None, str(xp.evaluate("window.__pwned")))
    nm = xp.locator(".rrow input").evaluate_all("els=>els.map(e=>e.value)")
    check("zararlı ad düz metin olarak gösterilir", any("<img" in n for n in nm), str(nm))
    col = xp.evaluate("document.querySelector('.rrow').style.getPropertyValue('--c')")
    check("geçersiz renk paletteki güvenli bir renge düşer", col.startswith("#") and len(col) == 7, col)

    xctx2 = new_context(browser, viewport={"width": 1280, "height": 800})
    xctx2.route("**/nominatim.openstreetmap.org/**", lambda r: r.fulfill(
        status=200, content_type="application/json", headers={"access-control-allow-origin": "*"},
        body=json.dumps([{"name": EVIL_NAME, "display_name": EVIL_NAME + ", İstanbul", "lat": "41.0", "lon": "29.0"}])))
    xp2 = open_app(xctx2)
    xp2.fill("#q", "xx"); xp2.press("#q", "Enter")
    xp2.wait_for_selector(".res:not(.msg)", timeout=5000); xp2.wait_for_timeout(500)
    check("zararlı yer adı kod çalıştıramaz", xp2.evaluate("window.__pwned") is None)
    check("zararlı yer adı etiket olarak değil metin olarak görünür", "<img" in xp2.inner_text(".res:not(.msg) .r1"))

    # --------------------------------------------------------- hata yok mu
    print("Genel")
    allerr = pg.errors + ep.errors + op.errors + up.errors + pg2.errors + src.errors + fresh.errors + mob.errors
    check("hiç JavaScript hatası yok", not allerr, str(allerr[:3]))

    # Dosya taşımalarında bir yolu kaçırmak siteyi sessizce bozar; yerel isteklerin hiçbiri 404 vermemeli
    lctx = new_context(browser, viewport={"width": 1280, "height": 800})
    lpg = lctx.new_page()
    bad = []
    origin = BASE.split("/", 3)[0] + "//" + BASE.split("/", 3)[2]
    lpg.on("response", lambda r: bad.append(f"{r.status} {r.url}") if r.url.startswith(origin) and r.status >= 400 else None)
    lpg.goto(BASE)
    lpg.wait_for_selector(".leaflet-container")
    lpg.wait_for_timeout(800)
    check("sayfanın yüklediği hiçbir yerel dosya 404 vermez", not bad, str(bad))

    cdp = lctx.new_cdp_session(lpg)
    cdp.send("Page.enable")
    man = cdp.send("Page.getAppManifest")
    check("manifest hatasız çözülür", not man.get("errors") and man.get("data"), str(man.get("errors")))
    mdata = json.loads(man["data"]) if man.get("data") else {}
    check("manifest ikonları ve başlangıç adresi geçerli",
          mdata.get("icons") and all(i["src"].startswith("icons/") for i in mdata["icons"]) and mdata.get("start_url") == "../",
          str(mdata)[:200])
    for i in mdata.get("icons", []):
        r = lctx.request.get(BASE + "assets/" + i["src"])
        check("manifest ikonu erişilebilir: " + i["src"], r.status == 200, str(r.status))

    browser.close()

print(f"\n{passed} geçti, {len(failures)} başarısız")
if failures:
    print("Başarısız:", *failures, sep="\n  - ")
    sys.exit(1)
