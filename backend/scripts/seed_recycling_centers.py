#!/usr/bin/env python3
"""Seed sample recycling centers into the GreenLoop database.

Run against the live Neon DB:
    DATABASE_URL=<neon_url> python -m backend.scripts.seed_recycling_centers

Run locally:
    python -m backend.scripts.seed_recycling_centers
"""

import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "../..")))

from backend.app.db.session import SessionLocal
from backend.app.models.recycling_center import RecyclingCenter


SAMPLE_CENTERS = [
    {
        "name": "GreenHub Recycling Centre",
        "address": "12 Eco Park Road, Sector 5, New Delhi, Delhi 110001",
        "phone": "+91-11-2345-6789",
        "email": "greenhub@greenloop.in",
        "website": "https://greenhub-recycling.in",
        "description": (
            "Full-service community recycling centre accepting plastic, paper, "
            "metal, glass, and electronic waste. Open 7 days a week."
        ),
        "accepted_categories": "PLASTIC,PAPER,METAL,GLASS,E_WASTE",
        "opening_hours": "Mon–Sat 8:00 AM – 6:00 PM, Sun 9:00 AM – 3:00 PM",
        "latitude": 28.6448,
        "longitude": 77.2167,
        "is_active": True,
    },
    {
        "name": "CleanEarth E-Waste Hub",
        "address": "Plot 45, Industrial Area Phase 2, Gurugram, Haryana 122001",
        "phone": "+91-124-4567-890",
        "email": "info@cleanearth-ewaste.in",
        "website": None,
        "description": (
            "Specialised certified facility for safe disposal and recycling of electronic "
            "waste, batteries, and hazardous materials. Free drop-off for residents."
        ),
        "accepted_categories": "E_WASTE,HAZARDOUS",
        "opening_hours": "Mon–Fri 9:00 AM – 5:00 PM",
        "latitude": 28.4595,
        "longitude": 77.0266,
        "is_active": True,
    },
    {
        "name": "Organic Compost & Waste Centre",
        "address": "Village Road, Near Agricultural College, Noida, UP 201301",
        "phone": "+91-120-2345-678",
        "email": "compost@organicwaste.in",
        "website": None,
        "description": (
            "Community composting facility specialising in organic and food waste. "
            "Compost available free to residents for home gardens."
        ),
        "accepted_categories": "ORGANIC,GENERAL",
        "opening_hours": "Daily 7:00 AM – 7:00 PM",
        "latitude": 28.5355,
        "longitude": 77.3910,
        "is_active": True,
    },
    {
        "name": "PaperBack Recycling Co-op",
        "address": "33 Market Street, Connaught Place, New Delhi, Delhi 110001",
        "phone": "+91-11-9876-5432",
        "email": "paperback@coop.in",
        "website": "https://paperback-coop.in",
        "description": (
            "Paper and cardboard recycling cooperative run by the local residents' "
            "association. Also accepts glass bottles and aluminium cans."
        ),
        "accepted_categories": "PAPER,GLASS,METAL",
        "opening_hours": "Mon–Sat 10:00 AM – 4:00 PM",
        "latitude": 28.6319,
        "longitude": 77.2195,
        "is_active": True,
    },
    {
        "name": "Metro Scrap & Recycling Depot",
        "address": "Unit 7, Phase 3 Industrial Estate, Faridabad, Haryana 121001",
        "phone": "+91-129-3456-789",
        "email": "depot@metroscrap.in",
        "website": None,
        "description": (
            "Large-scale scrap metal and multi-material recycling depot. Accepts "
            "all metal categories including steel, copper, and aluminium. "
            "Bulk drop-off available."
        ),
        "accepted_categories": "METAL,PLASTIC,GENERAL",
        "opening_hours": "Mon–Sat 8:00 AM – 8:00 PM",
        "latitude": 28.4089,
        "longitude": 77.3178,
        "is_active": True,
    },
]


def seed(skip_existing: bool = True) -> None:
    db = SessionLocal()
    try:
        added = 0
        skipped = 0
        for data in SAMPLE_CENTERS:
            existing = (
                db.query(RecyclingCenter)
                .filter(RecyclingCenter.name == data["name"])
                .first()
            )
            if existing and skip_existing:
                skipped += 1
                print(f"  [SKIP] '{data['name']}' already exists (id={existing.id}).")
                continue

            center = RecyclingCenter(**data)
            db.add(center)
            db.commit()
            db.refresh(center)
            added += 1
            print(f"  [ADD]  '{center.name}' created (id={center.id}).")

        print(f"\nDone. Added {added}, skipped {skipped} existing records.")
    except Exception as exc:
        db.rollback()
        print(f"[ERROR] Seed failed: {exc}", file=sys.stderr)
        raise
    finally:
        db.close()


if __name__ == "__main__":
    print("Seeding recycling centers...")
    seed()
