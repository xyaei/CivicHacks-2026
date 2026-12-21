"""Command line for the BailLens ingestion pipeline (run from the backend folder).

  python -m ingest sources                         list sources
  python -m ingest run civera_csv --dry-run        check new exports without writing anything
  python -m ingest run civera_csv                  load new exports from the inbox into MongoDB
  python -m ingest run civera_csv --path FILE.csv  load one specific file
  python -m ingest run trial_court_datasets        download changed official datasets
  python -m ingest run state_extracts              load NY (and PA) extracts from pipeline/out
  python -m ingest status                          last runs
  python -m ingest redact-existing --yes           remove defendant names (and case titles) already in MongoDB

Schedule it with cron, for example every night at 2:15:
  15 2 * * * cd /path/to/backend && .venv/bin/python -m ingest run civera_csv >> ingest.log 2>&1
"""
import argparse
import sys

from ingest import config
from ingest.sources import SOURCES
from ingest.store import AlreadyRunning, DryRunStore, MongoStore


def mongo_store():
    from app.db import db

    if db is None:
        sys.exit("MONGODB_URI is not set. Use --dry-run, or add it to backend/.env.")
    return MongoStore(db)


def main(argv=None):
    parser = argparse.ArgumentParser(prog="python -m ingest", description="BailLens data ingestion")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("sources", help="list available sources")
    run_p = sub.add_parser("run", help="collect from a source")
    run_p.add_argument("source", choices=sorted(SOURCES))
    run_p.add_argument("--path", help="file or folder (civera_csv, state_extracts); default is the inbox / pipeline/out")
    run_p.add_argument("--states", help="state_extracts only: comma-separated, e.g. NY,PA (default: all available)")
    run_p.add_argument("--dry-run", action="store_true", help="validate and report, write nothing to MongoDB")
    sub.add_parser("status", help="show the last runs")
    red = sub.add_parser("redact-existing", help="remove defendant names already stored in MongoDB")
    red.add_argument("--yes", action="store_true", help="confirm")
    args = parser.parse_args(argv)

    if args.cmd == "sources":
        for name, cls in sorted(SOURCES.items()):
            print(f"{name:22} {cls.description}")
        return 0

    if args.cmd == "status":
        for r in mongo_store().recent_runs():
            print(f"{r['started_at']:%Y-%m-%d %H:%M} {r['source']:22} {r['status']:7} {r['totals']}")
        return 0

    if args.cmd == "redact-existing":
        if not args.yes:
            sys.exit("This permanently removes defendant names from the cases collection. Re-run with --yes.")
        print(f"removed names from {mongo_store().redact_existing_names()} records")
        return 0

    from ingest import pipeline

    cls = SOURCES[args.source]
    if args.source == "civera_csv":
        source = cls(path=args.path)
    elif args.source == "state_extracts":
        source = cls(path=args.path, states=args.states.split(",") if args.states else None)
    else:
        source = cls()
    store = DryRunStore(config.DRY_RUN_DIR) if args.dry_run else mongo_store()
    try:
        report = pipeline.run(source, store)
    except AlreadyRunning as e:
        sys.exit(str(e))
    t = report["totals"]
    print(f"{args.source}: {len(report['files'])} file(s), {t['new']} new, {t['updated']} updated, "
          f"{t['unchanged']} unchanged, {t['invalid']} invalid, {t['duplicates']} duplicates"
          + (f", {t['dataset_rows']} dataset rows" if t["dataset_rows"] else ""))
    if args.dry_run:
        print(f"dry run report: {config.DRY_RUN_DIR}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
