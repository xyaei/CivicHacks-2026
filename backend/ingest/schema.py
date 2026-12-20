"""The shape every ingested case record must have before it is stored."""
from datetime import date, datetime, timezone
from typing import Optional

import re

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.record_hash import clean_date, clean_money, clean_text, hash_record


class CaseRecord(BaseModel):
    """One criminal case with a bail decision, normalized.

    Field names match the existing `cases` collection so the dashboard and the
    blockchain worker keep working. `crime_committed` is kept next to
    `charge_description` until the old name is retired.
    """

    model_config = ConfigDict(extra="ignore")

    record_id: Optional[str] = Field(default=None, description='Identity across states, e.g. "MA-12650277", "NY-<case id>"')
    state: str = Field(default="MA", description="Two-letter state code")
    id: Optional[int] = Field(default=None, description="Massachusetts source id (Civera); not used for other states")
    case_number: str
    court_department: Optional[str] = None
    court_division: str
    court_location: Optional[str] = None
    case_type: Optional[str] = None
    case_status: Optional[str] = None
    file_date: str = Field(description="YYYY-MM-DD")
    date: Optional[str] = Field(default=None, description="Bail decision date as given by the source (YYYY-MM-DD)")
    judge: Optional[str] = None
    charge_description: Optional[str] = None
    bond: Optional[float] = Field(default=None, ge=0)
    cash: Optional[float] = Field(default=None, ge=0)
    defense_lawyer: Optional[str] = None
    defendant_name: Optional[str] = None
    canonical_county: Optional[str] = None
    canonical_boston: Optional[str] = None
    release_decision: Optional[str] = None
    bail_type: Optional[str] = None
    representation_type: Optional[str] = None
    source: Optional[str] = None
    source_url: Optional[str] = None

    @field_validator("id", mode="before")
    @classmethod
    def _id(cls, v):
        if v is None or str(v).strip() == "":
            return None
        n = float(str(v).strip())
        if not n.is_integer() or n <= 0:
            raise ValueError(f"id must be a positive whole number, got {v!r}")
        return int(n)

    @field_validator(
        "case_number", "court_department", "court_division", "court_location", "case_type",
        "case_status", "judge", "charge_description", "defense_lawyer", "defendant_name",
        "canonical_county", "canonical_boston", "release_decision", "bail_type",
        "representation_type", "source", "source_url", "record_id",
        mode="before",
    )
    @classmethod
    def _text(cls, v):
        return clean_text(v)

    @field_validator("file_date", "date", mode="before")
    @classmethod
    def _date(cls, v):
        d = clean_date(v)
        if d is None:
            return None
        try:
            parsed = date.fromisoformat(d)
        except ValueError:
            raise ValueError(f"not a valid date: {v!r}")
        if parsed.year < 1990 or parsed > datetime.now(timezone.utc).date():
            raise ValueError(f"date out of range: {d}")
        return d

    @field_validator("bond", "cash", mode="before")
    @classmethod
    def _money(cls, v):
        cents = clean_money(v)
        if cents is None and v not in (None, "") and str(v).strip().lower() not in ("nan", "none", "n/a", "na"):
            raise ValueError(f"not a money amount: {v!r}")
        return None if cents is None else cents / 100

    @field_validator("state", mode="before")
    @classmethod
    def _state(cls, v):
        code = (clean_text(v) or "MA").upper()
        if not re.fullmatch(r"[A-Z]{2}", code):
            raise ValueError(f"not a state code: {v!r}")
        return code

    @model_validator(mode="after")
    def _identity(self):
        if not self.record_id:
            if self.state != "MA" or self.id is None:
                raise ValueError("missing id: needs record_id, or a Massachusetts numeric id")
            self.record_id = f"MA-{self.id}"
        if not re.fullmatch(r"[A-Z]{2}-[A-Za-z0-9._-]{1,64}", self.record_id):
            raise ValueError(f"record_id must look like MA-12345 or NY-ABC123, got {self.record_id!r}")
        if not self.record_id.startswith(self.state + "-"):
            raise ValueError(f"record_id {self.record_id} does not match state {self.state}")
        return self

    def to_document(self) -> dict:
        doc = self.model_dump()
        doc["crime_committed"] = doc["charge_description"]  # legacy name the analytics still read
        if doc["id"] is None:
            doc.pop("id")  # other states are identified by record_id only
        return doc

    def content_hash(self) -> str:
        """Canonical v1 hash, identical to what the blockchain worker certifies."""
        return hash_record(self.to_document())
