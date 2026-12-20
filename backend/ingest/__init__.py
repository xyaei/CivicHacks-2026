"""BailLens data ingestion.

Collects court records only from authorized sources, cleans and validates them,
and stores them in MongoDB with version history. The blockchain worker then
certifies new and changed records on its own (it watches the cases collection).

Run `python -m ingest --help` from the backend folder.
"""
