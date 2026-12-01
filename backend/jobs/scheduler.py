"""
backend/jobs/scheduler.py
==========================
APScheduler configuration for Daily Job Intelligence background synchronization.
Runs collection on startup and daily at 6:00 AM.
"""

from __future__ import annotations

import logging
from typing import Optional
from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger

from backend.database import SessionLocal
from backend.jobs.collector import run_job_collection

logger = logging.getLogger(__name__)

_SCHEDULER: Optional[BackgroundScheduler] = None


def daily_job_sync_task() -> None:
    """Scheduled task to execute job collection."""
    logger.info("Executing scheduled daily job synchronization...")
    with SessionLocal() as db:
        try:
            res = run_job_collection(db)
            logger.info("Daily job sync completed: %s", res)
        except Exception:
            logger.exception("Error during scheduled job sync")


def start_job_scheduler() -> Optional[BackgroundScheduler]:
    """Start background scheduler configured for daily 6:00 AM execution."""
    global _SCHEDULER
    if _SCHEDULER is not None and _SCHEDULER.running:
        return _SCHEDULER

    try:
        _SCHEDULER = BackgroundScheduler()
        _SCHEDULER.add_job(
            daily_job_sync_task,
            trigger=CronTrigger(hour=6, minute=0),
            id="daily_job_sync_job",
            replace_existing=True,
        )
        _SCHEDULER.add_job(daily_job_sync_task, id="initial_job_sync")
        _SCHEDULER.start()
        logger.info("APScheduler initialized for Daily Job Intelligence (Daily @ 6:00 AM).")
        return _SCHEDULER
    except Exception as e:
        logger.error(f"Failed to start APScheduler: {e}")
        return None


def stop_job_scheduler() -> None:
    """Shut down scheduler on app termination."""
    global _SCHEDULER
    if _SCHEDULER is not None and _SCHEDULER.running:
        _SCHEDULER.shutdown(wait=False)
        logger.info("APScheduler shut down.")
