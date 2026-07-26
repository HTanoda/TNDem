from __future__ import annotations

from datetime import date, timedelta


def is_business_day(d: date, holidays: set[str]) -> bool:
    """土日でなく、holidays（ISO 文字列の集合）にも含まれない日を営業日とみなす。"""
    if d.weekday() >= 5:
        return False
    return d.isoformat() not in holidays


def business_days_until(deadline: date, today: date, holidays: set[str]) -> int:
    """締切までの営業日数。フロントエンドと挙動を厳密に一致させること。

    - deadline == today → 0
    - deadline > today → (today, deadline] の営業日数
    - deadline < today → (deadline, today] の営業日数 n を数え -n を返す。
      ただし n == 0 なら -1（期限切れは最低 -1）。
    """
    if deadline == today:
        return 0
    if deadline > today:
        count = 0
        d = today + timedelta(days=1)
        while d <= deadline:
            if is_business_day(d, holidays):
                count += 1
            d += timedelta(days=1)
        return count
    count = 0
    d = deadline + timedelta(days=1)
    while d <= today:
        if is_business_day(d, holidays):
            count += 1
        d += timedelta(days=1)
    return -count if count > 0 else -1
