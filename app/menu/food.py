"""What kind of food a dish is: a rice dish, a noodle dish or a drink.

Worked out from the dish's names and category, so vendors have nothing extra to fill
in and dishes they add later are covered too. Used for the pet (app/pet): the kind a
student orders most decides what their panda grows into.
"""

import re
from enum import Enum


class FoodKind(Enum):
    RICE = "rice"
    NOODLE = "noodle"
    TEA = "tea"  # every drink


# English words are matched whole: "steak" contains "tea"
_NOODLE = (
    r"麵(?!包)|麺|粄條|河粉|米粉|冬粉|粉絲|米線|米苔目"
    r"|\b(noodles?|ramen|udon|soba|pasta|spaghetti|vermicelli)\b"
)
_RICE = r"飯|丼|便當|粥|壽司|\b(rice(?! milk)|bento|donburi|sushi)\b"
_DRINK = (
    r"(?<!沙)茶(?!葉蛋|碗蒸|油|鵝)|咖啡|拿鐵|(牛奶|鮮奶)(?!.*鍋|吐司|麵包)|豆漿|米漿"
    r"|可可|多多|飲|冰沙|汁$"
    r"|\b(tea(?! eggs?)|latte|coffee|juice|milk(?! toast| bread| hot pot)|soda|cola|yakult)\b"
)
# Looked for in this order: "green tea noodles" are noodles
_KINDS = (
    (FoodKind.NOODLE, _NOODLE),
    (FoodKind.RICE, _RICE),
    (FoodKind.TEA, _DRINK),
)


def food_kind(name_zh: str, name_en: str, category_zh: str) -> FoodKind:
    """The dish's own name decides; the category only when the name says nothing.

    A dish that is none of the three (greens, soup, ...) counts as rice.
    """
    # "咖哩飯（附紅茶）" is a rice dish: what is in brackets does not count
    plain, category = (
        re.sub(r"[（(].*?[）)]", "", text).strip() for text in (name_zh, category_zh)
    )
    for text in (plain, name_en, category):
        for kind, words in _KINDS:
            if re.search(words, text, re.IGNORECASE):
                return kind
    return FoodKind.RICE
