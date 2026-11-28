#!/usr/bin/env python3
"""data/*.csv (자료 목록) + data/*.json (검색기 JSON 내보내기) 를 합쳐 seed.js 를 만든다.
같은 글 ID를 공유하는 자료는 하나로 합치고, 겹치면 최신 파일 값을 우선한다.
사용: python3 -I tools/build-seed.py"""
import csv, glob, json, os, re
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
groups = []           # dict: ids(set), t, ty, pl, f(set), d0, d1, r, vh
owner = {}            # post id -> group index
for path in sorted(glob.glob(os.path.join(root, "data", "*.csv"))):   # 파일명 순 = 오래된 것 먼저
    for row in csv.DictReader(open(path, encoding="utf-8-sig")):
        ids = {int(x) for x in re.findall(r"/b/characterai/(\d+)", row["모든 글 링크"] + " " + row["최신 링크"])}
        if not ids: continue
        g = dict(ids=ids, t=row["최신 제목"], ty=row["종류"], pl=row["플랫폼"], f=set(row["기능"].split()),
                 d0=row["첫 글"], d1=row["최신 글"], r=int(row["추천 합"] or 0), last=max(ids))
        hit = {owner[i] for i in ids if i in owner}
        for gi in hit:                      # 겹치는 기존 자료 흡수
            o = groups[gi]
            if o is None: continue
            g["ids"] |= o["ids"]; g["f"] |= o["f"]
            g["d0"] = min(g["d0"], o["d0"]); 
            if o["last"] > g["last"]: g.update(t=o["t"], d1=o["d1"], last=o["last"])
            g["r"] = max(g["r"], o["r"]); groups[gi] = None
        groups.append(g)
        for i in g["ids"]: owner[i] = len(groups) - 1
out = []
for g in groups:
    if g is None: continue
    out.append([min(g["ids"]), g["t"], g["ty"], "" if g["pl"] == "기타" else g["pl"], " ".join(sorted(g["f"])),
                g["d0"], g["d1"], g["r"], sorted(g["ids"])])
out.sort(key=lambda x: -max(x[8]))
# 검색기 JSON 내보내기(data/*.json): 글 단위 실제 데이터. 같은 글은 나중 파일 우선
P = {}
for path in sorted(glob.glob(os.path.join(root, "data", "*.json"))):
    for q in json.load(open(path, encoding="utf-8"))["posts"]:
        if q.get("tu"): continue                       # 제목 모르는 자리표시 글은 제외
        P[q["id"]] = [q["id"], q["t"], q.get("c", ""), q.get("a", ""), q.get("d", ""), q.get("cm", 0), q.get("v", 0), q.get("r", 0)]
plist = sorted(P.values(), key=lambda x: -x[0])
built = max([x[6] for x in out] + [x[4][:10] for x in plist if x[4]])
js = "// 자동 생성 파일 (tools/build-seed.py). 직접 고치지 마세요.\n// g: [시리즈ID, 최신 제목, 종류, 플랫폼, 기능, 첫 글 날짜, 최신 글 날짜, 추천 합, [글 ID...]]\n// p: [글 ID, 제목, 말머리, 작성자, 날짜, 댓글, 조회, 추천]\nvar ARCA_SEED = " + \
     json.dumps({"ver": built + "-" + str(sum(len(x[8]) for x in out)) + "-" + str(len(plist)), "built": built, "g": out, "p": plist}, ensure_ascii=False, separators=(",", ":")) + ";\n"
open(os.path.join(root, "seed.js"), "w", encoding="utf-8").write(js)
print(f"자료 {len(out)}개(글 {sum(len(x[8]) for x in out)}개) + 글 데이터 {len(plist)}개, 기준 {built}, {len(js.encode())//1024}KB")
print("ver", json.loads(js.split("= ",1)[1].rstrip(";\n"))["ver"])
