"""ダミーデータ投入スクリプト.

TNDEM_DATA_DIR 環境変数、または既定の dev-data/ にサンプル案件・マスタを書き込む。
既存データがある場合は --force が無いと中止する。

使い方:
    python scripts\\seed.py            # dev-data/ に投入
    python scripts\\seed.py --force    # 既存を削除して再生成
    python scripts\\seed.py --count 40 # 件数指定
"""
from __future__ import annotations

import argparse
import random
import shutil
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))

from app.core.config import get_settings  # noqa: E402
from app.core.models import (  # noqa: E402
    Case,
    CategoryMaster,
    ConfigDoc,
    Instruction,
)
from app.core.storage import save_case_new, save_config_doc  # noqa: E402

random.seed(20260418)

CATEGORIES = [
    ("予算", ["当初予算", "補正予算", "決算"], 10),
    ("議会", ["本会議", "委員会", "議員対応"], 20),
    ("調査", ["現地調査", "アンケート", "統計"], 30),
    ("事業", ["委託業務", "補助事業", "工事"], 40),
    ("広報", ["刊行物", "Web更新", "イベント"], 50),
    ("庶務", ["人事", "契約", "備品"], 60),
]

LOCATIONS = ["本庁舎3F", "本庁舎5F", "出先A", "出先B", "在宅", "会議室1", "会議室2"]
ASSIGNEES = ["tanoda", "yamada", "suzuki", "sato", "takahashi", "ito", "watanabe"]
TAGS = ["年次業務", "議会対応", "要注意", "外部依頼", "国庫", "県補助"]

TITLE_PREFIXES = ["◯◯事業の", "△△業務の", "令和8年度", "住民向け", "庁内向け", "★急ぎ★"]
TITLE_BODIES = [
    "資料作成", "実施計画策定", "現地確認", "契約手続", "報告書とりまとめ",
    "システム更新", "マニュアル整備", "関係課調整", "予算要求", "成果報告",
]

STATUSES = ["未着手", "進行中", "進行中", "進行中", "保留", "完了", "完了"]

INSTRUCTION_SAMPLES = [
    ("指示", "4月末までに骨子を作って共有してください。"),
    ("指示", "関係課と日程調整をお願いします。"),
    ("報告", "骨子作成完了、来週レビューに回します。"),
    ("報告", "先方より追加資料の依頼あり、対応中です。"),
    ("メモ", "昨年度は5月頭に問合せが集中した。同じ時期は要注意。"),
    ("報告", "委託業者との打合せ終了。仕様書案あり。"),
    ("指示", "見積3社から取ってください。"),
]

ISSUES_SAMPLES = [
    "", "", "",
    "関係課との日程が合わない。",
    "予算の裏付けが未確定。",
    "先方からの回答待ち。",
    "必要人員が足りていない。",
]


def make_title() -> str:
    return random.choice(TITLE_PREFIXES) + random.choice(TITLE_BODIES)


def make_case(fy: int, major: str, minor: str, order: int, created_bias_days: int) -> Case:
    created = datetime.now() - timedelta(days=created_bias_days + random.randint(0, 5))
    duration = random.randint(7, 90)
    start = (created + timedelta(days=random.randint(0, 10))).date()
    deadline = start + timedelta(days=duration)
    status = random.choice(STATUSES)
    progress = {
        "未着手": 0,
        "進行中": random.choice([10, 25, 40, 55, 70]),
        "保留": random.choice([20, 30, 50]),
        "完了": 100,
    }[status]
    assignees = random.sample(ASSIGNEES, k=random.randint(1, 2))
    tags = random.sample(TAGS, k=random.randint(0, 2))

    instructions: list[Instruction] = []
    n_inst = random.choices([0, 1, 2, 3, 4], weights=[1, 2, 3, 2, 1])[0]
    t = created + timedelta(hours=2)
    for _ in range(n_inst):
        kind, text = random.choice(INSTRUCTION_SAMPLES)
        t = t + timedelta(days=random.randint(1, 7), hours=random.randint(0, 8))
        instructions.append(Instruction(
            at=t,
            by=random.choice(ASSIGNEES),
            kind=kind,  # type: ignore[arg-type]
            text=text,
        ))

    now = datetime.now()
    completed = now - timedelta(days=random.randint(0, 30)) if status == "完了" else None

    from ulid import ULID
    return Case(
        id=str(ULID()),
        fiscal_year=fy,
        major_category=major,
        minor_category=minor,
        category_order=order,
        title=make_title(),
        location=random.choice(LOCATIONS),
        start_date=start,
        deadline=deadline,
        status=status,  # type: ignore[arg-type]
        progress_pct=progress,
        issues=random.choice(ISSUES_SAMPLES),
        memo="",
        assignees=assignees,
        tags=tags,
        instructions=instructions,
        template_of=None,
        is_template=False,
        manual_notes="",
        created_at=created,
        created_by=random.choice(ASSIGNEES),
        updated_at=max([i.at for i in instructions] + [created]),
        updated_by=random.choice(ASSIGNEES),
        completed_at=completed,
    )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--count", type=int, default=35, help="生成件数")
    parser.add_argument("--force", action="store_true", help="既存データを削除して再生成")
    args = parser.parse_args()

    settings = get_settings()
    data_dir = settings.data_dir
    print(f"[seed] data_dir = {data_dir}")

    existing = list(settings.cases_dir.glob("*.json"))
    if existing and not args.force:
        print(f"[seed] 既存の案件が {len(existing)} 件あります。--force で上書きしてください。")
        return 1
    if existing:
        for p in existing:
            p.unlink()
        if settings.index_path.exists():
            settings.index_path.unlink()
        shutil.rmtree(settings.activity_dir, ignore_errors=True)
        settings.activity_dir.mkdir(parents=True, exist_ok=True)

    # マスタを保存
    config = ConfigDoc(
        categories=[CategoryMaster(major=m, minors=list(minors), order=o) for (m, minors, o) in CATEGORIES],
        locations=LOCATIONS,
        statuses=["未着手", "進行中", "保留", "完了"],
        tag_suggestions=TAGS,
    )
    save_config_doc(config)
    print(f"[seed] config saved: {settings.config_path}")

    # 会計年度の決定（4月以降はその年度、それ以前は前年度）
    today = date.today()
    fy_now = today.year if today.month >= 4 else today.year - 1

    generated = 0
    for _ in range(args.count):
        major, minors, order = random.choice(CATEGORIES)
        minor = random.choice(minors)
        fy = random.choices([fy_now, fy_now - 1], weights=[4, 1])[0]
        bias = random.randint(0, 60) if fy == fy_now else random.randint(180, 360)
        case = make_case(fy, major, minor, order + random.randint(0, 5), bias)
        save_case_new(case)
        generated += 1

    print(f"[seed] generated {generated} cases")
    print(f"[seed] done. Start the server and open the UI to see the data.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
