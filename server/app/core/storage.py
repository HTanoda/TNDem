from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable, Iterable

from filelock import FileLock, Timeout

from .config import get_settings
from .models import Case, CaseSummary, ConfigDoc

LOCK_TIMEOUT_SEC = 5.0

# (mtime_ns, size, CaseSummary) を case_id で引くインメモリキャッシュ。
# `list_summaries()` 呼び出しごとに cases_dir の各ファイルを stat し、
# 変わったものだけ JSON を再パースする。別プロセスが共有ドライブ上で
# ファイルを更新したケース（os.replace は mtime を変える）でも検知できる。
_SUMMARY_CACHE: dict[str, tuple[int, int, CaseSummary]] = {}
_CACHE_LOCK = threading.Lock()


def _reset_index_cache() -> None:
    """テスト用途 / 明示的破棄。"""
    with _CACHE_LOCK:
        _SUMMARY_CACHE.clear()


def _to_summary(c: Case) -> CaseSummary:
    return CaseSummary(
        id=c.id,
        fiscal_year=c.fiscal_year,
        major_category=c.major_category,
        minor_category=c.minor_category,
        category_order=c.category_order,
        title=c.title,
        status=c.status,
        progress_pct=c.progress_pct,
        deadline=c.deadline,
        start_date=c.start_date,
        assignees=c.assignees,
        updated_at=c.updated_at,
        importance=c.importance,
    )


class ConflictError(Exception):
    """楽観ロック競合（If-Match と現状の updated_at が不一致）。"""


class NotFoundError(Exception):
    pass


def _json_default(obj):
    if isinstance(obj, (datetime,)):
        return obj.isoformat()
    from datetime import date
    if isinstance(obj, date):
        return obj.isoformat()
    raise TypeError(f"not JSON serializable: {type(obj)}")


def _atomic_write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".tmp-", suffix=".json", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2, default=_json_default)
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _read_json(path: Path) -> dict:
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def _case_path(case_id: str) -> Path:
    return get_settings().cases_dir / f"{case_id}.json"


def _lock_for(case_id: str) -> FileLock:
    lock_path = get_settings().locks_dir / f"{case_id}.lock"
    return FileLock(str(lock_path), timeout=LOCK_TIMEOUT_SEC)


def load_case(case_id: str) -> Case:
    path = _case_path(case_id)
    if not path.exists():
        raise NotFoundError(case_id)
    return Case.model_validate(_read_json(path))


def find_archived_case(case_id: str) -> tuple[Case, int] | None:
    """archive/<fy>/cases/<id>.json をすべての年度から検索。見つかれば (Case, fy)、無ければ None。"""
    root = get_settings().data_dir / "archive"
    if not root.exists():
        return None
    for p in sorted(root.iterdir(), key=lambda x: x.name, reverse=True):
        if not p.is_dir():
            continue
        try:
            fy = int(p.name)
        except ValueError:
            continue
        f = p / "cases" / f"{case_id}.json"
        if f.exists():
            try:
                return Case.model_validate(_read_json(f)), fy
            except Exception:
                continue
    return None


def save_case_new(case: Case) -> None:
    path = _case_path(case.id)
    if path.exists():
        raise ValueError(f"case already exists: {case.id}")
    try:
        with _lock_for(case.id):
            _atomic_write_json(path, case.model_dump(mode="json"))
    except Timeout as e:
        raise ConflictError("lock timeout") from e
    _invalidate_index(case.id)


def save_case_update(case: Case, if_match: datetime) -> Case:
    try:
        with _lock_for(case.id):
            current = load_case(case.id)
            if current.updated_at != if_match:
                raise ConflictError(f"updated_at mismatch (disk={current.updated_at.isoformat()})")
            now = datetime.now(timezone.utc).replace(tzinfo=None)
            # updated_at が厳密に単調増加するよう、同一/過去時刻なら 1µs 進める
            if now <= current.updated_at:
                now = current.updated_at + timedelta(microseconds=1)
            case.updated_at = now
            _atomic_write_json(_case_path(case.id), case.model_dump(mode="json"))
    except Timeout as e:
        raise ConflictError("lock timeout") from e
    _invalidate_index(case.id)
    return case


def mutate_case(case_id: str, mutator: Callable[[Case], None]) -> Case:
    """filelock 下で load → mutator(case) → updated_at 更新 → atomic write。
    楽観ロック不要の部分更新（指示の追記/編集/削除、添付メタ更新）用。"""
    try:
        with _lock_for(case_id):
            case = load_case(case_id)
            mutator(case)
            now = datetime.now(timezone.utc).replace(tzinfo=None)
            if now <= case.updated_at:
                now = case.updated_at + timedelta(microseconds=1)
            case.updated_at = now
            _atomic_write_json(_case_path(case.id), case.model_dump(mode="json"))
    except Timeout as e:
        raise ConflictError("lock timeout") from e
    _invalidate_index(case_id)
    return case


def save_case_overwrite(case: Case) -> Case:
    """既存ファイルを if_match チェックなしで上書きする。添付ディレクトリには触れない。
    インポートの既存 ID 更新（指示・添付メタを保ったまま置換）用。"""
    try:
        with _lock_for(case.id):
            _atomic_write_json(_case_path(case.id), case.model_dump(mode="json"))
    except Timeout as e:
        raise ConflictError("lock timeout") from e
    _invalidate_index(case.id)
    return case


def delete_case(case_id: str) -> None:
    try:
        with _lock_for(case_id):
            p = _case_path(case_id)
            if p.exists():
                p.unlink()
            # 添付実体も削除
            adir = _attachment_dir(case_id)
            if adir.exists():
                for f in adir.iterdir():
                    try:
                        f.unlink()
                    except OSError:
                        pass
                try:
                    adir.rmdir()
                except OSError:
                    pass
    except Timeout as e:
        raise ConflictError("lock timeout") from e
    _invalidate_index(case_id)


def snapshot_cases_dir(label: str = "import") -> Path:
    """cases/ と attachments/ を zip に固めて snapshots/ に保存する。

    全件置換等の破壊的操作の前にバックアップとして呼び出す。
    """
    import zipfile

    settings = get_settings()
    snap_dir = settings.data_dir / "snapshots"
    snap_dir.mkdir(parents=True, exist_ok=True)
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    out = snap_dir / f"{label}_{ts}.zip"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
        for src_dir, arc_prefix in [
            (settings.cases_dir, "cases"),
            (settings.attachments_dir, "attachments"),
        ]:
            if not src_dir.exists():
                continue
            for p in src_dir.rglob("*"):
                if p.is_file():
                    zf.write(p, arcname=f"{arc_prefix}/{p.relative_to(src_dir).as_posix()}")
    return out


def iter_cases() -> Iterable[Case]:
    for p in sorted(get_settings().cases_dir.glob("*.json")):
        try:
            yield Case.model_validate(_read_json(p))
        except Exception:
            print(f"[TNDem] 破損した案件ファイルをスキップ: {p}", file=sys.stderr)
            continue


def list_summaries() -> list[CaseSummary]:
    """キャッシュを使って summary を返す。mtime/size が変わったファイルだけ再パース。"""
    cases_dir = get_settings().cases_dir
    # dict: case_id -> (Path, st_mtime_ns, st_size)
    present: dict[str, tuple[Path, int, int]] = {}
    for p in cases_dir.glob("*.json"):
        if p.name.startswith(".tmp-"):
            continue
        try:
            st = p.stat()
        except FileNotFoundError:
            continue
        present[p.stem] = (p, st.st_mtime_ns, st.st_size)

    result: list[CaseSummary] = []
    with _CACHE_LOCK:
        # 削除されたものはキャッシュから落とす
        stale = [cid for cid in _SUMMARY_CACHE if cid not in present]
        for cid in stale:
            _SUMMARY_CACHE.pop(cid, None)

        # 変更/新規のものだけ再パース
        for case_id, (path, mtime_ns, size) in present.items():
            cached = _SUMMARY_CACHE.get(case_id)
            if cached is not None and cached[0] == mtime_ns and cached[1] == size:
                result.append(cached[2])
                continue
            try:
                c = Case.model_validate(_read_json(path))
            except Exception:
                print(f"[TNDem] 破損した案件ファイルをスキップ: {path}", file=sys.stderr)
                continue
            summary = _to_summary(c)
            _SUMMARY_CACHE[case_id] = (mtime_ns, size, summary)
            result.append(summary)

    return result


def _invalidate_index(case_id: str | None = None) -> None:
    """ローカル書込直後にキャッシュを無効化する。

    case_id を渡した場合はそのエントリだけ落とす。未指定なら全削除。
    mtime による検知もあるので厳密には不要だが、同一プロセス内で
    書込直後の呼び出しが確実に最新値を返すようにしたい場面で使う。
    """
    with _CACHE_LOCK:
        if case_id is None:
            _SUMMARY_CACHE.clear()
        else:
            _SUMMARY_CACHE.pop(case_id, None)


def load_config_doc() -> ConfigDoc:
    p = get_settings().config_path
    if not p.exists():
        return ConfigDoc()
    return ConfigDoc.model_validate(_read_json(p))


def save_config_doc(doc: ConfigDoc) -> None:
    p = get_settings().config_path
    doc.revision += 1
    _atomic_write_json(p, doc.model_dump(mode="json"))


def _config_lock() -> FileLock:
    lock_path = get_settings().locks_dir / "config.lock"
    return FileLock(str(lock_path), timeout=LOCK_TIMEOUT_SEC)


def ensure_user_registered(login: str, default_display: str = "") -> ConfigDoc:
    """login がマスタに未登録なら自動登録。

    - 未登録: display = default_display（空なら login）で新規作成。
    - 既登録かつ display が未カスタマイズ（空文字 or login と同一）の場合、
      default_display が有効なら display をそれで上書き（職員番号 → 氏名の一度きりの移行）。
    """
    try:
        with _config_lock():
            doc = load_config_doc()
            preferred = (default_display or "").strip()
            changed = False
            existing = next((u for u in doc.users if u.login == login), None)
            if existing is None:
                from .models import UserMaster
                doc.users.append(UserMaster(login=login, display=preferred or login))
                changed = True
            else:
                if (
                    preferred
                    and preferred != login
                    and (existing.display == "" or existing.display == login)
                ):
                    existing.display = preferred
                    changed = True
            if changed:
                save_config_doc(doc)
            return doc
    except Timeout as e:
        raise ConflictError("config lock timeout") from e


def replace_assignee_everywhere(alias: str, login: str) -> int:
    """全 case の assignees 内の `alias` を `login` に置換し、重複を除去。戻り値は変更件数。"""
    if alias == login:
        return 0
    count = 0
    for case_id in [p.stem for p in sorted(get_settings().cases_dir.glob("*.json"))]:
        try:
            with _lock_for(case_id):
                path = _case_path(case_id)
                if not path.exists():
                    continue
                c = Case.model_validate(_read_json(path))
                if alias not in c.assignees:
                    continue
                seen: set[str] = set()
                new_list: list[str] = []
                for a in c.assignees:
                    rep = login if a == alias else a
                    if rep not in seen:
                        seen.add(rep)
                        new_list.append(rep)
                c.assignees = new_list
                _atomic_write_json(path, c.model_dump(mode="json"))
                count += 1
        except Timeout:
            continue
    if count > 0:
        _invalidate_index()
    return count


def _archive_dir(fiscal_year: int) -> Path:
    return get_settings().data_dir / "archive" / str(fiscal_year) / "cases"


def archive_case(case_id: str) -> int:
    """case を archive/<fy>/cases/ に移動。添付実体も archive/<fy>/attachments/ へ。戻り値は fiscal_year。"""
    src = _case_path(case_id)
    if not src.exists():
        raise NotFoundError(case_id)
    try:
        with _lock_for(case_id):
            c = Case.model_validate(_read_json(src))
            dst_dir = _archive_dir(c.fiscal_year)
            dst_dir.mkdir(parents=True, exist_ok=True)
            dst = dst_dir / f"{case_id}.json"
            os.replace(str(src), str(dst))
            move_attachments_to_archive(case_id, c.fiscal_year)
    except Timeout as e:
        raise ConflictError("lock timeout") from e
    _invalidate_index(case_id)
    return c.fiscal_year


def archive_year(fiscal_year: int, status_filter: str | None = "完了") -> list[str]:
    """指定年度のうち status_filter に一致する案件をすべてアーカイブ。
    status_filter=None なら条件なし。戻り値は移動した case_id のリスト。
    """
    moved: list[str] = []
    for summary in list_summaries():
        if summary.fiscal_year != fiscal_year:
            continue
        if status_filter is not None and summary.status != status_filter:
            continue
        try:
            archive_case(summary.id)
            moved.append(summary.id)
        except (NotFoundError, ConflictError):
            continue
    return moved


def restore_case(case_id: str, fiscal_year: int) -> None:
    """archive/<fy>/cases/<id>.json を cases/<id>.json に戻す。添付も active 側へ。"""
    src = _archive_dir(fiscal_year) / f"{case_id}.json"
    if not src.exists():
        raise NotFoundError(f"archived case not found: {case_id}")
    dst = _case_path(case_id)
    if dst.exists():
        raise ValueError(f"case already exists in active folder: {case_id}")
    try:
        with _lock_for(case_id):
            dst.parent.mkdir(parents=True, exist_ok=True)
            os.replace(str(src), str(dst))
            restore_attachments_from_archive(case_id, fiscal_year)
    except Timeout as e:
        raise ConflictError("lock timeout") from e
    _invalidate_index(case_id)


def list_archive_years() -> list[tuple[int, int]]:
    """(fiscal_year, count) のリスト。fiscal_year 降順。"""
    root = get_settings().data_dir / "archive"
    if not root.exists():
        return []
    result: list[tuple[int, int]] = []
    for p in root.iterdir():
        if not p.is_dir():
            continue
        try:
            fy = int(p.name)
        except ValueError:
            continue
        cases_dir = p / "cases"
        if not cases_dir.exists():
            continue
        count = sum(1 for _ in cases_dir.glob("*.json"))
        if count > 0:
            result.append((fy, count))
    result.sort(key=lambda x: x[0], reverse=True)
    return result


def list_archived_cases(fiscal_year: int) -> list[CaseSummary]:
    d = _archive_dir(fiscal_year)
    if not d.exists():
        return []
    summaries: list[CaseSummary] = []
    for p in sorted(d.glob("*.json")):
        try:
            c = Case.model_validate(_read_json(p))
            summaries.append(_to_summary(c))
        except Exception:
            continue
    return summaries


def duplicate_cases_to_year(
    case_ids: list[str], target_fy: int, shift_dates: bool = True
) -> list[Case]:
    """指定案件を target_fy に複製。戻り値は新しい Case オブジェクトのリスト。"""
    from ulid import ULID

    user_now = datetime.now(timezone.utc).replace(tzinfo=None)
    # current_user を循環 import 回避のため遅延 import
    from .auth import current_user
    user = current_user()

    created: list[Case] = []
    for case_id in case_ids:
        try:
            src = load_case(case_id)
        except NotFoundError:
            continue
        shift_years = (target_fy - src.fiscal_year) if shift_dates else 0

        def _shift(d):
            if d is None or shift_years == 0:
                return d
            try:
                return d.replace(year=d.year + shift_years)
            except ValueError:
                # 2/29 などの閏日を跨ぐ場合は 2/28 にフォールバック
                return d.replace(year=d.year + shift_years, day=28)

        new_case = Case(
            id=str(ULID()),
            fiscal_year=target_fy,
            major_category=src.major_category,
            minor_category=src.minor_category,
            category_order=src.category_order,
            title=src.title,
            location=src.location,
            start_date=_shift(src.start_date),
            deadline=_shift(src.deadline),
            status="未着手",
            progress_pct=0,
            issues="",
            memo=src.memo,
            assignees=src.assignees,
            tags=src.tags,
            template_of=src.id,
            is_template=False,
            manual_notes=src.manual_notes,
            instructions=[],
            created_at=user_now,
            created_by=user,
            updated_at=user_now,
            updated_by=user,
            completed_at=None,
        )
        save_case_new(new_case)
        created.append(new_case)
    return created


def _attachment_dir(case_id: str, *, archived_fy: int | None = None) -> Path:
    if archived_fy is not None:
        return get_settings().data_dir / "archive" / str(archived_fy) / "attachments" / case_id
    return get_settings().attachments_dir / case_id


def attachment_path(case_id: str, attachment_id: str, filename: str, *, archived_fy: int | None = None) -> Path:
    return _attachment_dir(case_id, archived_fy=archived_fy) / f"{attachment_id}__{filename}"


def save_attachment_blob(case_id: str, attachment_id: str, filename: str, data: bytes) -> Path:
    """添付実体を保存する。tempfile → os.replace で原子的に書く。"""
    d = _attachment_dir(case_id)
    d.mkdir(parents=True, exist_ok=True)
    final = d / f"{attachment_id}__{filename}"
    fd, tmp = tempfile.mkstemp(prefix=".tmp-", suffix=".bin", dir=d)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp, final)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    return final


def delete_attachment_blob(case_id: str, attachment_id: str, filename: str) -> None:
    p = attachment_path(case_id, attachment_id, filename)
    if p.exists():
        p.unlink()


def move_attachments_to_archive(case_id: str, fiscal_year: int) -> None:
    """case のアーカイブと一緒に attachments/<case_id>/ を archive 側へ移動。"""
    src_dir = _attachment_dir(case_id)
    if not src_dir.exists():
        return
    dst_dir = _attachment_dir(case_id, archived_fy=fiscal_year)
    dst_dir.parent.mkdir(parents=True, exist_ok=True)
    if dst_dir.exists():
        # 既に archive 側にある場合はマージ
        for p in src_dir.iterdir():
            os.replace(str(p), str(dst_dir / p.name))
        try:
            src_dir.rmdir()
        except OSError:
            pass
    else:
        os.replace(str(src_dir), str(dst_dir))


def restore_attachments_from_archive(case_id: str, fiscal_year: int) -> None:
    src_dir = _attachment_dir(case_id, archived_fy=fiscal_year)
    if not src_dir.exists():
        return
    dst_dir = _attachment_dir(case_id)
    if dst_dir.exists():
        for p in src_dir.iterdir():
            os.replace(str(p), str(dst_dir / p.name))
        try:
            src_dir.rmdir()
        except OSError:
            pass
    else:
        dst_dir.parent.mkdir(parents=True, exist_ok=True)
        os.replace(str(src_dir), str(dst_dir))


def case_attachments_total_size(case_id: str) -> int:
    d = _attachment_dir(case_id)
    if not d.exists():
        return 0
    return sum(p.stat().st_size for p in d.iterdir() if p.is_file())


def append_activity(entry: dict) -> None:
    now = datetime.now()
    fname = f"{now:%Y-%m}.jsonl"
    p = get_settings().activity_dir / fname
    p.parent.mkdir(parents=True, exist_ok=True)
    line = json.dumps(entry, ensure_ascii=False, default=_json_default)
    with open(p, "a", encoding="utf-8") as f:
        f.write(line + "\n")
