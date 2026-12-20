from dataclasses import dataclass, field
from typing import Iterable, Iterator, Protocol


@dataclass
class RawBatch:
    """One file or API response from a source, before cleaning."""

    source: str
    ref: str  # file path or URL it came from
    sha256: str  # hash of the raw bytes, used to skip files already processed
    rows: Iterable[dict]
    kind: str = "cases"  # "cases" go to the cases collection; "dataset" is archived as-is
    meta: dict = field(default_factory=dict)


class Source(Protocol):
    name: str
    description: str

    def collect(self, store) -> Iterator[RawBatch]:
        """Yield batches that have not been processed before."""

    def done(self, batch: RawBatch) -> None:
        """Called after a batch was stored successfully."""
