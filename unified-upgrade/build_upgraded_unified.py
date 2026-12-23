#!/usr/bin/env python3
"""
Deterministic, assertion-checked builder for the upgraded Unified Creativos Gift POS & T-Shirt
distribution, starting from the exact live Firebase Hosting release d0e57f24d170b665.
"""
import glob
import hashlib
import json
import os
import re
import shutil
import subprocess
import zipfile

SCRATCH = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/53d14692-1da1-41bd-bdf9-ad2e5992e5f8/scratch"
LIVE_ZIP = os.path.join(SCRATCH, "respaldo-creativos-2026-12-23", "04-firebase-hosting-sistema-unificado-en-vivo-d0e57f24d170b665.zip")
SUITE_RAW = os.path.join(SCRATCH, "unified-src", "thermalMcpSuite.raw.js")
OUT_ROOT = os.path.join(SCRATCH, "upgraded-unified")
OUT_DIST = os.path.join(OUT_ROOT, "dist")
OUT_ASSETS = os.path.join(OUT_DIST, "assets")

UNCHANGED_PREFIXES = (
    "vendor-react-",
    "vendor-motion-",
    "vendor-firebase-",
    "vendor-charts-",
    "vendor-barcode-",
    "workbox-window.",
)


def replace_once(content: str, target: str, replacement: str, label: str) -> str:
    cnt = content.count(target)
    if cnt != 1:
        raise AssertionError(f"[{label}] Expected exactly 1 match, found {cnt} for: {target[:120]!r}")
    return content.replace(target, replacement, 1)


def short_hash(seed: bytes) -> str:
    # Vite-style 8-char alphanumeric hash
    digest = hashlib.sha256(seed).digest()
    alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
    return "".join(alphabet[b % len(alphabet)] for b in digest[:8])


def main() -> None:
    if os.path.exists(OUT_ROOT):
        shutil.rmtree(OUT_ROOT)
    os.makedirs(OUT_ROOT, exist_ok=True)

    with zipfile.ZipFile(LIVE_ZIP, "r") as zf:
        zf.extractall(OUT_ROOT)

    assert os.path.isdir(OUT_ASSETS), "dist/assets missing"
    assert os.path.isfile(SUITE_RAW), "thermalMcpSuite.raw.js missing"

    # 1. Add compiled thermalMcpSuite module (ensure vendor-react side-effect import matches Vite chunks)
    suite_code = open(SUITE_RAW, encoding="utf-8").read()
    suite_code = 'import"./vendor-react-GDoSFfQw.js";' + suite_code
    suite_hash = short_hash(b"thermalMcpSuite:2026-12-23:" + suite_code.encode("utf-8"))
    suite_filename = f"thermalMcpSuite-{suite_hash}.js"
    open(os.path.join(OUT_ASSETS, suite_filename), "w", encoding="utf-8").write(suite_code)
    print(f"[+] Added {suite_filename} ({len(suite_code)} bytes)")

    # 2. Upgrade printerService-CnbCc4iX.js -> re-export universal PrinterService
    p_printer = os.path.join(OUT_ASSETS, "printerService-CnbCc4iX.js")
    open(p_printer, "w", encoding="utf-8").write(
        f'import{{PrinterService as c}}from"./{suite_filename}";export{{c as PrinterService}};\n'
    )
    print("[+] Upgraded printerService-CnbCc4iX.js")

    # 3. Upgrade printReports-Dlc4Ex2f.js -> use universal in-app print modal (sync & async with photo loading)
    p_reports = os.path.join(OUT_ASSETS, "printReports-Dlc4Ex2f.js")
    txt_rep = open(p_reports, encoding="utf-8").read()
    txt_rep = f'import{{openHtmlInPrintModal as __cgsOpenPrintModal,openAsyncHtmlInPrintModal as __cgsOpenAsyncPrintModal}}from"./{suite_filename}";' + txt_rep
    txt_rep = replace_once(
        txt_rep,
        'function Q(o,a){const d=window.open("","_blank");if(!d){q(E(o,a,"",!1));return}const n=E(o,a);d.document.open(),d.document.write(n),d.document.close()}',
        'function Q(o,a){__cgsOpenPrintModal(E(o,a,"",!1),o)}',
        "printReports.Q",
    )
    txt_rep = replace_once(
        txt_rep,
        'function fe(o,a,d="Pedidos del Día"){const n=window.open("","_blank");n&&(n.document.open(),n.document.write(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${t(d)}</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;display:flex;align-items:center;justify-content:center;min-height:90vh;color:#334155;background:#f8fafc;margin:0;}.box{background:#fff;padding:24px 32px;border-radius:16px;border:1px solid #e2e8f0;text-align:center;box-shadow:0 4px 20px rgba(15,23,42,0.06);}</style></head><body><div class="box"><div style="font-size:15px;font-weight:700;color:#0f172a;">Preparando ordenes e imágenes de diseño...</div><div style="font-size:12px;color:#64748b;margin-top:6px;">Un momento por favor</div></div></body></html>`),n.document.close());const r=o.filter(u=>!u.deleted&&u.status!=="cancelado");(async()=>{',
        'function fe(o,a,d="Pedidos del Día"){const r=o.filter(u=>!u.deleted&&u.status!=="cancelado");__cgsOpenAsyncPrintModal(`${d} - ${a.storeName||"Creativos Gift Shop"}`,async()=>{',
        "printReports.fe.head",
    )
    txt_rep = replace_once(
        txt_rep,
        '`;if(n){const e=E(`${d} - ${a.storeName}`,I,y);n.document.open(),n.document.write(e),n.document.close()}else{const e=E(`${d} - ${a.storeName}`,I,y,!1);q(e)}})()}',
        '`;return E(`${d} - ${a.storeName}`,I,y,!1)})}',
        "printReports.fe.tail",
    )
    open(p_reports, "w", encoding="utf-8").write(txt_rep)
    print("[+] Upgraded printReports-Dlc4Ex2f.js")

    # 4. Upgrade pdf-N4ZbzXB-.js -> only invoke navigator.share on real mobile touch devices; desktop downloads PDF directly
    p_pdf = os.path.join(OUT_ASSETS, "pdf-N4ZbzXB-.js")
    txt_pdf = open(p_pdf, encoding="utf-8").read()
    txt_pdf = f'import{{isMobileTouchDevice as __cgsIsMobileTouch}}from"./{suite_filename}";' + txt_pdf
    txt_pdf = replace_once(
        txt_pdf,
        'async function Ee(l,c){const F=navigator;if(typeof F.share=="function"&&(typeof F.canShare=="function"?F.canShare({files:[l]}):!0))',
        'async function Ee(l,c){const F=navigator;if(__cgsIsMobileTouch()&&typeof F.share=="function"&&(typeof F.canShare=="function"?F.canShare({files:[l]}):!0))',
        "pdf.sharePdfFileNative",
    )
    open(p_pdf, "w", encoding="utf-8").write(txt_pdf)
    print("[+] Upgraded pdf-N4ZbzXB-.js")

    # 5. Upgrade CashCut-DdhVovyb.js -> route Corte de Caja printing through universal PrinterService.openPrintWindow
    p_cash = os.path.join(OUT_ASSETS, "CashCut-DdhVovyb.js")
    txt_cash = open(p_cash, encoding="utf-8").read()
    txt_cash = f'import{{PrinterService as __cgsPrinterSvc}}from"./{suite_filename}";' + txt_cash
    txt_cash = replace_once(
        txt_cash,
        'o=window.open("","_blank","width=400,height=600");',
        'o=__cgsPrinterSvc.openPrintWindow("Corte de Caja");',
        "CashCut.openPrintWindow",
    )
    open(p_cash, "w", encoding="utf-8").write(txt_cash)
    print("[+] Upgraded CashCut-DdhVovyb.js")

    # 6. Upgrade SalesHistory-BLRO50EY.js -> route formal Quote printing through universal PrinterService.openPrintWindow
    p_sales = os.path.join(OUT_ASSETS, "SalesHistory-BLRO50EY.js")
    txt_sales = open(p_sales, encoding="utf-8").read()
    txt_sales = f'import{{PrinterService as __cgsPrinterSvc}}from"./{suite_filename}";' + txt_sales
    txt_sales = replace_once(
        txt_sales,
        'N=window.open("","","width=850,height=800");',
        'N=__cgsPrinterSvc.openPrintWindow("Cotización Formal");',
        "SalesHistory.openPrintWindow",
    )
    open(p_sales, "w", encoding="utf-8").write(txt_sales)
    print("[+] Upgraded SalesHistory-BLRO50EY.js")

    # 7. Upgrade Products-CRsCZNcz.js -> route single & batch barcode printing through universal PrinterService.openPrintWindow
    p_prod = os.path.join(OUT_ASSETS, "Products-CRsCZNcz.js")
    txt_prod = open(p_prod, encoding="utf-8").read()
    txt_prod = f'import{{PrinterService as __cgsPrinterSvc}}from"./{suite_filename}";' + txt_prod
    txt_prod = replace_once(
        txt_prod,
        'Q=window.open("","","width=400,height=300");',
        'Q=__cgsPrinterSvc.openPrintWindow("Etiqueta Código de Barras");',
        "Products.singleBarcode",
    )
    txt_prod = replace_once(
        txt_prod,
        'te=window.open("","","width=800,height=600");',
        'te=__cgsPrinterSvc.openPrintWindow("Lote Etiquetas Código de Barras");',
        "Products.batchBarcode",
    )
    open(p_prod, "w", encoding="utf-8").write(txt_prod)
    print("[+] Upgraded Products-CRsCZNcz.js")

    # 8. Upgrade Settings-9U6ZePvg.js -> render ThermalPrinterAndMcpPanels (4x6" printer + MCP 2.1 token)
    p_set = os.path.join(OUT_ASSETS, "Settings-9U6ZePvg.js")
    txt_set = open(p_set, encoding="utf-8").read()
    txt_set = f'import{{ThermalPrinterAndMcpPanels as __cgsThermalPanels}}from"./{suite_filename}";' + txt_set
    anchor_set = 'e.jsxs("section",{className:"space-y-3 rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-sm",children:[e.jsx("div",{className:"flex flex-wrap items-center justify-between gap-2",children:e.jsxs("div",{children:[e.jsx("h2",{className:"text-base font-bold tracking-tight text-slate-900",children:"Mantenimiento y Respaldo"})'
    txt_set = replace_once(
        txt_set,
        anchor_set,
        'e.jsx(__cgsThermalPanels,{toast:o,storeSettings:a}),' + anchor_set,
        "Settings.panels",
    )
    open(p_set, "w", encoding="utf-8").write(txt_set)
    print("[+] Upgraded Settings-9U6ZePvg.js")

    # 9. Upgrade Orders-IIV6irPM.js (T-Shirt Orders) -> batch 4x6" button + per-order 4x6" thermal label button + Boxful auto-print
    p_ord_shirt = os.path.join(OUT_ASSETS, "Orders-IIV6irPM.js")
    txt_os = open(p_ord_shirt, encoding="utf-8").read()
    txt_os = f'import{{printShirtShippingLabels as __cgsPrintShirtLabels,maybeAutoPrintBoxfulShirtLabel as __cgsAutoBoxfulLabel}}from"./{suite_filename}";' + txt_os
    anchor_os_top = 'e.jsx("button",{type:"button",className:"btn-ghost px-3 py-2 text-xs",disabled:o.length===0,onClick:()=>Ne(o,N,b===j?`Pedidos de Hoy (${b})`:`Pedidos del Día (${b})`),children:"🖨️ Imprimir Día"})'
    txt_os = replace_once(
        txt_os,
        anchor_os_top,
        anchor_os_top + ',e.jsxs("button",{type:"button",className:"btn-soft px-3 py-2 text-xs",disabled:r.length===0,onClick:()=>void __cgsPrintShirtLabels(r,N,x),title:"Imprimir guías térmicas 4x6 pulgadas para los pedidos filtrados",children:["🏷️ Guías 4×6 (",r.length,")"]})',
        "Orders-shirt.topBatchBtn",
    )
    anchor_os_boxful = 'x(`📦 Guía Boxful generada: ${o.trackingNumber}`);return}'
    txt_os = replace_once(
        txt_os,
        anchor_os_boxful,
        'x(`📦 Guía Boxful generada: ${o.trackingNumber}`),void __cgsAutoBoxfulLabel({...t,carrier:o.carrier,trackingNumber:o.trackingNumber,trackingUrl:o.trackingUrl},d,x);return}',
        "Orders-shirt.boxfulAuto",
    )
    anchor_os_card = 'e.jsxs("div",{className:"grid grid-cols-1 gap-2 sm:grid-cols-3",children:[e.jsx("button",{type:"button",className:"btn-primary",onClick:b,children:"🧾 Orden Taller PDF"}),e.jsxs("button",{className:"btn-soft",onClick:M,disabled:C,children:["📄 ",C?"Generando...":"Etiqueta PDF"]}),'
    txt_os = replace_once(
        txt_os,
        anchor_os_card,
        'e.jsxs("div",{className:"grid grid-cols-1 gap-2 sm:grid-cols-4",children:[e.jsx("button",{type:"button",className:"btn-primary",onClick:b,children:"🧾 Orden Taller PDF"}),e.jsx("button",{type:"button",className:"btn-soft font-extrabold",onClick:()=>void __cgsPrintShirtLabels([{...t,carrier:w,trackingNumber:h.trim(),trackingUrl:g.trim()}],d,x),title:"Imprimir guía en impresora térmica 4x6 pulgadas (ZPL / TSPL / USB / Navegador)",children:"🏷️ Guía 4×6\\""}),e.jsxs("button",{className:"btn-soft",onClick:M,disabled:C,children:["📄 ",C?"Generando...":"Etiqueta PDF"]}),',
        "Orders-shirt.cardBtn",
    )
    open(p_ord_shirt, "w", encoding="utf-8").write(txt_os)
    print("[+] Upgraded Orders-IIV6irPM.js")

    # 10. Upgrade Orders-9aeMATz6.js (Gift POS Orders) -> 1-click 4x6" thermal shipping label button in Datos de Envío
    p_ord_pos = os.path.join(OUT_ASSETS, "Orders-9aeMATz6.js")
    txt_op = open(p_ord_pos, encoding="utf-8").read()
    txt_op = replace_once(
        txt_op,
        'import{S,',
        f'import{{printPosShippingLabel as __cgsPrintPosLabel}}from"./{suite_filename}";import{{S,',
        "Orders-pos.import",
    )
    anchor_op = 'e.jsxs("div",{className:"flex justify-between items-center mb-1",children:[e.jsxs("h4",{className:"font-bold text-purple-900 text-sm uppercase flex items-center gap-2",children:[e.jsx("i",{className:"fas fa-truck"})," Datos de Envío"]}),(v==null?void 0:v.boxfulApiKey)&&e.jsxs("button",{onClick:qe,disabled:be||i.isLocalDelivery,className:"text-[10px] font-black bg-purple-600 text-white px-2 py-1 rounded-lg hover:bg-purple-700 disabled:opacity-50 transition-all flex items-center gap-1 shadow-sm",children:[e.jsx("i",{className:`fas fa-${be?"spinner fa-spin":"magic"}`}),"Generar Boxful"]})]})'
    replacement_op = 'e.jsxs("div",{className:"flex flex-wrap justify-between items-center gap-2 mb-1",children:[e.jsxs("h4",{className:"font-bold text-purple-900 text-sm uppercase flex items-center gap-2",children:[e.jsx("i",{className:"fas fa-truck"})," Datos de Envío"]}),e.jsxs("div",{className:"flex items-center gap-1.5",children:[e.jsxs("button",{type:"button",onClick:()=>void __cgsPrintPosLabel(t,i,v,f),className:"text-[10px] font-black bg-slate-900 text-white px-2.5 py-1 rounded-lg hover:bg-slate-800 transition-all flex items-center gap-1 shadow-sm",title:"Imprimir guía térmica 4x6 pulgadas",children:[e.jsx("i",{className:"fas fa-print"}),"Guía 4×6\\""]}),(v==null?void 0:v.boxfulApiKey)&&e.jsxs("button",{onClick:qe,disabled:be||i.isLocalDelivery,className:"text-[10px] font-black bg-purple-600 text-white px-2 py-1 rounded-lg hover:bg-purple-700 disabled:opacity-50 transition-all flex items-center gap-1 shadow-sm",children:[e.jsx("i",{className:`fas fa-${be?"spinner fa-spin":"magic"}`}),"Generar Boxful"]})]})]})'
    txt_op = replace_once(txt_op, anchor_op, replacement_op, "Orders-pos.shippingHeader")
    open(p_ord_pos, "w", encoding="utf-8").write(txt_op)
    print("[+] Upgraded Orders-9aeMATz6.js")

    # 11. Compute fresh immutable cache-busting filenames for all app JS chunks (preserving vendor-* and CSS)
    rename_map: dict[str, str] = {}
    for fname in sorted(os.listdir(OUT_ASSETS)):
        if not fname.endswith(".js"):
            continue
        if fname == suite_filename or fname.startswith(UNCHANGED_PREFIXES):
            continue
        m = re.match(r"^(.+)-[A-Za-z0-9_-]{8}\.js$", fname)
        assert m, f"Unexpected asset name format: {fname}"
        stem = m.group(1)
        raw_bytes = open(os.path.join(OUT_ASSETS, fname), "rb").read()
        nh = short_hash(b"cgs-unified-20261223:" + fname.encode("utf-8") + b":" + raw_bytes)
        new_fname = f"{stem}-{nh}.js"
        assert new_fname != fname
        rename_map[fname] = new_fname

    # Also update UnifiedModules preload list so thermalMcpSuite is known if preloaded
    # Apply bijection replacement across all JS files, index.html, and sw.js
    for fname in list(os.listdir(OUT_ASSETS)):
        if not fname.endswith(".js"):
            continue
        fpath = os.path.join(OUT_ASSETS, fname)
        txt = open(fpath, encoding="utf-8").read()
        for old_name, new_name in rename_map.items():
            if old_name in txt:
                txt = txt.replace(old_name, new_name)
        open(fpath, "w", encoding="utf-8").write(txt)

    # Rename the JS files on disk
    for old_name, new_name in rename_map.items():
        os.rename(os.path.join(OUT_ASSETS, old_name), os.path.join(OUT_ASSETS, new_name))

    # Update index.html
    p_html = os.path.join(OUT_DIST, "index.html")
    html_txt = open(p_html, encoding="utf-8").read()
    for old_name, new_name in rename_map.items():
        if old_name in html_txt:
            html_txt = html_txt.replace(old_name, new_name)
    open(p_html, "w", encoding="utf-8").write(html_txt)
    html_md5 = hashlib.md5(html_txt.encode("utf-8")).hexdigest()

    # Update sw.js precache manifest (replace renamed assets, update index.html revision, add suite_filename)
    p_sw = os.path.join(OUT_DIST, "sw.js")
    sw_txt = open(p_sw, encoding="utf-8").read()
    for old_name, new_name in rename_map.items():
        sw_txt = sw_txt.replace(f"assets/{old_name}", f"assets/{new_name}")
    sw_txt = re.sub(
        r'\{url:"index\.html",revision:"[0-9a-f]+"\}',
        f'{{url:"index.html",revision:"{html_md5}"}}',
        sw_txt,
        count=1,
    )
    sw_txt = replace_once(
        sw_txt,
        f'{{url:"index.html",revision:"{html_md5}"}}',
        f'{{url:"index.html",revision:"{html_md5}"}},{{url:"assets/{suite_filename}",revision:null}}',
        "sw.precacheSuite",
    )
    open(p_sw, "w", encoding="utf-8").write(sw_txt)
    print(f"[+] Updated index.html (md5={html_md5}) and sw.js ({len(rename_map)} app chunks re-hashed)")

    # 12. Verify ZERO stale references and 100% valid ES module bundling across all entry & lazy chunks!
    all_dist_files = set()
    for root, _, files in os.walk(OUT_DIST):
        for f in files:
            rel = os.path.relpath(os.path.join(root, f), OUT_DIST).replace("\\", "/")
            all_dist_files.add(rel)

    # Verify every precached URL in sw.js exists on disk
    sw_urls = re.findall(r'\{url:"([^"]+)",revision:', sw_txt)
    assert len(sw_urls) >= 50, f"Expected >=50 precache URLs, got {len(sw_urls)}"
    for u in sw_urls:
        assert u in all_dist_files, f"sw.js precache URL missing on disk: {u}"
    print(f"[✓] Verified all {len(sw_urls)} sw.js precache URLs exist on disk")

    # Verify no old renamed asset string remains anywhere
    for fpath in glob.glob(os.path.join(OUT_ASSETS, "*.js")) + [p_html, p_sw]:
        content = open(fpath, encoding="utf-8").read()
        for old_name in rename_map:
            assert old_name not in content, f"Stale reference to {old_name} found in {fpath}"
    print("[✓] Verified zero stale chunk references")

    # Run esbuild full bundle check starting from every JS chunk in dist/assets to verify syntax + all imports/exports!
    entry_index = rename_map["index-EsI6wvn2.js"]
    check_tmp = os.path.join(SCRATCH, "unified-src", "_verify_bundle")
    if os.path.exists(check_tmp):
        shutil.rmtree(check_tmp)
    cmd = [
        "npx", "esbuild",
        os.path.join(OUT_ASSETS, entry_index),
        "--bundle", "--splitting", "--format=esm", "--target=es2020",
        f"--outdir={check_tmp}", "--log-level=warning"
    ]
    subprocess.run(cmd, cwd="/home/antigravity/Yona3112/creativos-t-shirt", check=True)
    shutil.rmtree(check_tmp)
    print(f"[✓] esbuild full module graph & export resolution PASSED for {entry_index} and all lazy chunks!")
    print(f"[✓] Total files in upgraded dist/: {len(all_dist_files)}")


if __name__ == "__main__":
    main()
