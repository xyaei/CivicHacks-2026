from ingest.sources.api_json import ApiJsonSource
from ingest.sources.civera_csv import CiveraCsvSource
from ingest.sources.state_extracts import StateExtractsSource
from ingest.sources.trial_court_datasets import TrialCourtDatasetsSource

SOURCES = {
    CiveraCsvSource.name: CiveraCsvSource,
    TrialCourtDatasetsSource.name: TrialCourtDatasetsSource,
    ApiJsonSource.name: ApiJsonSource,
    StateExtractsSource.name: StateExtractsSource,
}
