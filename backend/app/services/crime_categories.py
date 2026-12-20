"""
Map raw crime_committed strings to dashboard categories.
Rules run in order; the first match wins. Patterns cover Massachusetts
statute cites, New York PL/VTL codes, Pennsylvania charge text, and
New Jersey 2C cites and sample-report language.
"""
import re

CATEGORY_ORDER = [
    "Homicide",
    "Sexual assault",
    "Kidnapping",
    "Robbery",
    "Assault",
    "Threats / harassment",
    "Protection order",
    "Burglary",
    "Trespass",
    "Theft / larceny",
    "Stolen property",
    "Fraud / forgery",
    "Drugs",
    "Weapons",
    "DUI",
    "Motor vehicle",
    "Property damage",
    "Obstruction / contempt",
    "Public order",
    "Child endangerment",
    "Conspiracy / attempt",
    "Fugitive / warrant",
    "Other",
]

# (pattern, category) — first match wins; case-insensitive
_CATEGORY_RULES = [
    (r"MURDER|MANSLAUGHTER|HOMICIDE|PL\s*125|c265\s*§\s*1\b|2C:11-", "Homicide"),
    (r"INDECENT|SEXUAL|RAPE|LEWD|SODOM|PORNOGRAPHY|PL\s*130|c272\s*§\s*16|c272\s*§\s*4|c272\s*§\s*29|c265\s*§\s*22|c265\s*§\s*23|c265\s*§\s*13B|2C:14-", "Sexual assault"),
    (r"KIDNAP|PL\s*135|c265\s*§\s*26|2C:13-", "Kidnapping"),
    (r"ROBBERY|PL\s*160|c265\s*§\s*17|c265\s*§\s*19|2C:15-", "Robbery"),
    (r"A&B|ASSAULT|ASLT|BATTERY|MENACING|STRANGUL|RECKLESSLY ENDANGER|c265\s*§\s*13|c265\s*§\s*15|PL\s*120|PL\s*121|2C:12-", "Assault"),
    (r"THREAT|HARASS|STALK|INTIMIDAT|c275\s*§\s*2|c268\s*§\s*13B|c258E|PL\s*240\.2|PL\s*120\.45|2C:12-3|2C:33-4", "Threats / harassment"),
    (r"ABUSE PREVENTION|PROTECTION ORDER|RESTRAINING|209A|c209A|PL\s*215\.51|PL\s*215\.52", "Protection order"),
    (r"B&E|BURGLAR|BURG-|BREAKING|HOME INVASION|c266\s*§\s*16|c266\s*§\s*17|c266\s*§\s*18|c265\s*§\s*18C|PL\s*140\.[23]|2C:18-2", "Burglary"),
    (r"TRESPASS|CRIM TRES|c266\s*§\s*120|PL\s*140\.0|PL\s*140\.1|2C:18-3", "Trespass"),
    (r"LARCENY|SHOPLIFT|THEFT|RETAIL THEFT|c266\s*§\s*30|PL\s*155|2C:20-[123]|2C:20-11", "Theft / larceny"),
    (r"STOLEN PROPERTY|RECEIV|c266\s*§\s*60|PL\s*165|2C:20-7", "Stolen property"),
    (r"FRAUD|FORGERY|FORGED|EMBEZZLE|IDENTITY|FALSE CHECK|c266\s*§\s*28|c267\s*§|PL\s*170|PL\s*190|2C:21-", "Fraud / forgery"),
    (r"DRUG|FENTANYL|COCAINE|HEROIN|MARIJUANA|CANNABIS|CONTRL SUBST|CONTR SUBST|SCHD|SCHEDULE|MANUFACTURE.*DELIVER|POSSESSION WITH INTENT|c\.?94C|PL\s*220|PL\s*221|2C:35-", "Drugs"),
    (r"FIREARM|WEAPON|HANDGUN|AMMUNITION|FID CARD|INSTRUMENT OF CRIME|c269\s*§?\s*10|c265\s*§\s*18B|PL\s*265|2C:39-", "Weapons"),
    (r"\bOUI\b|\bDUI\b|\bDWI\b|OPERATING UNDER|BAC\s*\.?08|VTL\s*1192|c90\s*§\s*24", "DUI"),
    (r"MOTOR\s*VEH|LICENSE\s*SUSPENDED|UNLIC OPER|UNAUTH USE MOTOR|REGISTRATION|MARKED LANES|c90\s*§|c89\s*§|VTL\s|OPERAT", "Motor vehicle"),
    (r"VANDAL|MALICIOUS|MISCHIEF|DAMAGE PROP|c266\s*§\s*126|c266\s*§\s*127|PL\s*145|2C:17-", "Property damage"),
    (r"RESIST|CONTEMPT|OBSTRUCT|FALSE REPORT|ESCAPE|c268\s*§\s*32B|PL\s*195|PL\s*205|PL\s*215|2C:29-", "Obstruction / contempt"),
    (r"DISORDERLY|RIOT|LOITER|PUBLIC ORDER|c272\s*§\s*53|PL\s*240|2C:33-2", "Public order"),
    (r"ENDANGER.*CHILD|CHILD.*ENDANGER|WELFARE OF CHILD|INJUR CHILD|PL\s*260", "Child endangerment"),
    (r"CONSPIRACY|ATTEMPT|PL\s*105|PL\s*110|2C:5-", "Conspiracy / attempt"),
    (r"FUGITIVE|WARRANT|c276\s*§\s*20", "Fugitive / warrant"),
]

_COMPILED = [(re.compile(p, re.I), cat) for p, cat in _CATEGORY_RULES]


def categorize(crime: str) -> str:
    """Return category for a crime_committed string. Returns 'Other' if no rule matches."""
    if not crime or not str(crime).strip():
        return "Other"
    text = str(crime).strip()
    for pattern, category in _COMPILED:
        if pattern.search(text):
            return category
    return "Other"


def normalize_category(value: str | None) -> str | None:
    if not value:
        return None
    text = str(value).strip()
    return text if text in CATEGORY_ORDER else None
