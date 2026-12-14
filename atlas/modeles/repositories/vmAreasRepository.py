# -*- coding:utf-8 -*-

import ast
import json

from sqlalchemy import distinct, select
from sqlalchemy.dialects.postgresql import array
from sqlalchemy.sql.expression import func, and_, or_, nulls_first
from sqlalchemy.sql.functions import coalesce

from flask import current_app
from werkzeug.exceptions import NotFound
from atlas.modeles.entities.vmAreas import (
    VmAreas,
    VmBibAreasTypes,
    VmCorAreas,
    VmAreaStatTaxonomyGroup,
    VmAreaStats,
    VmAreasWithObs,
)
from atlas.modeles.entities.vmObservations import VmObservations
from atlas.modeles.entities.vmTaxons import (
    VmTaxonArea,
    VmTaxonAreaByRange,
    YearRanges,
)
from atlas.env import db


def getAllAreas(session):
    req = session.query(distinct(VmAreas.area_name), VmAreas.id_area).all()
    areaList = list()
    for r in req:
        temp = {"label": r[0], "value": r[1]}
        areaList.append(temp)
    return areaList


def searchAreas(search, limit=50):
    like_search = "%" + search.replace(" ", "%") + "%"

    query = (
        db.session.query(VmAreasWithObs)
        .filter(func.unaccent(VmAreasWithObs.area_name).ilike(func.unaccent(like_search)))
        .filter(VmAreasWithObs.type_code.in_(current_app.config["TYPE_TERRITOIRE_SHEET"]))
        .order_by(VmAreasWithObs.area_name)
        .limit(limit)
    )

    results = query.all()
    return [{"label": r.area_name, "value": r.id_area, "type_name": r.type_name} for r in results]


def getAreaFromIdArea(id_area):
    area = (
        db.session.query(
            VmAreas.area_name,
            VmAreas.id_area,
            VmAreas.area_code,
            VmAreas.description,
            VmAreas.area_geojson,
            VmBibAreasTypes.type_name,
        )
        .join(VmBibAreasTypes, VmAreas.id_type == VmBibAreasTypes.id_type)
        .filter(VmAreas.id_area == id_area)
        .one_or_none()
    )

    if not area:
        raise NotFound()
    area_dict = {
        "areaName": area.area_name,
        "areaID": str(area.id_area),
        "areaCode": str(area.area_code),
        "areaGeoJson": ast.literal_eval(area.area_geojson),
        "typeName": area.type_name,
        "description": area.description,
        "areasParent": [],
    }

    subquery = (
        db.session.query(VmCorAreas.id_area_parent)
        .filter(VmCorAreas.id_area == id_area)
        .subquery()
    )

    areas_parent = (
        db.session.query(
            VmAreas.area_name,
            VmAreas.id_area,
            VmAreas.area_code,
            VmBibAreasTypes.type_code,
            VmBibAreasTypes.type_name,
        )
        .join(subquery, subquery.c.id_area_parent == VmAreas.id_area)
        .join(VmBibAreasTypes, VmBibAreasTypes.id_type == VmAreas.id_type)
        .all()
    )

    areas_parent_serialized = [
        {
            "areaName": area.area_name,
            "areaID": str(area.id_area),
            "areaCode": str(area.area_code),
            "typeCode": str(area.type_code),
            "typeName": area.type_name,
        }
        for area in areas_parent
    ]
    area_dict["areasParent"] = areas_parent_serialized
    return area_dict


def getAreasGeojson(id_areas):
    """Return the GeoJSON geometry of the given areas.

    The geometries do not depend on the taxon: a client can therefore cache them
    and only download the ones it is missing when browsing another species sheet.

    Parameters
    ----------
    id_areas : list<int>

    Returns
    -------
    list<dict>
        list of {"id_area", "area_name", "type_code", "type_name", "geojson"}
    """
    if not id_areas:
        return []

    results = (
        db.session.query(
            VmAreas.id_area,
            VmAreas.area_name,
            VmBibAreasTypes.type_code,
            VmBibAreasTypes.type_name,
            VmAreas.area_geojson,
        )
        .join(VmBibAreasTypes, VmAreas.id_type == VmBibAreasTypes.id_type)
        .filter(VmAreas.id_area.in_(id_areas))
        .all()
    )

    return [
        {
            "id_area": r.id_area,
            "area_name": r.area_name,
            "type_code": r.type_code,
            "type_name": r.type_name,
            "geojson": json.loads(r.area_geojson),
        }
        for r in results
        if r.area_geojson
    ]


def getAreasByTaxon(cd_ref):
    """Return a list of areas when a taxon is present
    ⚠ : areas smaller than the sensibilty level or diffusion are excluded

    Parameters
    ----------
    cd_ref : int

    Returns
    -------
    list<dict>
        _description_
    """
    results = (
        (db.session.execute(select(func.atlas.find_all_taxons_childs(cd_ref)))).scalars().all()
    )
    taxons = [cd_ref]
    for r in results:
        taxons.append(r)

    param = {"taxonsList": taxons, "list_id_type": current_app.config["TYPE_TERRITOIRE_SHEET"]}
    results = (
        db.session.query(
            distinct(VmAreas.id_area).label("id_area"),
            VmAreas.area_name.label("area_name"),
            VmBibAreasTypes.type_code.label("type_code"),
            VmBibAreasTypes.type_name.label("type_name"),
        )
        .join(
            VmTaxonArea,
            and_(
                VmAreas.id_area == VmTaxonArea.id_area,
                VmTaxonArea.cd_ref == func.any(array(param["taxonsList"])),
            ),
        )
        .join(VmBibAreasTypes, VmAreas.id_type == VmBibAreasTypes.id_type)
        .filter(VmBibAreasTypes.type_code == func.any(array(param["list_id_type"])))
        .order_by(VmBibAreasTypes.type_name.asc(), VmAreas.area_name.asc())
        .all()
    )

    areas = {}
    nb_territory = 0
    nb_area_type = 0
    for r in results:
        municipality = {
            "id_area": r.id_area,
            "area_name": r.area_name,
            "type_name": r.type_name,
        }
        if r.type_code not in areas:
            areas[r.type_code] = []
            nb_area_type += 1
        areas[r.type_code].append(municipality)
        nb_territory += 1
    areas["length"] = nb_territory
    areas["nb_area_type"] = nb_area_type
    return areas


def get_species_by_taxonomic_group(id_area):
    """
    Get number of species by taxonimy group:
    """
    result = (
        db.session.query(
            VmAreaStatTaxonomyGroup.nb_species.label("nb_species"),
            VmAreaStatTaxonomyGroup.group2_inpn.label("group2_inpn"),
            VmAreaStatTaxonomyGroup.nb_taxon_patrimonial.label("nb_taxon_patrimonial"),
            VmAreaStatTaxonomyGroup.nb_taxon_menace.label("nb_threatened"),
            VmAreaStatTaxonomyGroup.nb_species_in_teritory.label("nb_species_in_teritory"),
        )
        .filter(VmAreaStatTaxonomyGroup.id_area == id_area)
        .all()
    )
    info_chart = dict()
    for r in result:
        info_chart[r.group2_inpn] = {
            "nb_species": r.nb_species,
            "nb_patrimonial": r.nb_taxon_patrimonial,
            "nb_threatened": r.nb_threatened,
            "nb_species_in_teritory": r.nb_species_in_teritory,
        }
    return info_chart


def get_nb_observations_taxonomic_group(id_area):
    """
    Get number of species by taxonimy group:
    """
    result = (
        db.session.query(
            VmAreaStatTaxonomyGroup.nb_obs.label("nb_obs"),
            VmAreaStatTaxonomyGroup.group2_inpn.label("group2_inpn"),
        )
        .filter(VmAreaStatTaxonomyGroup.id_area == id_area)
        .all()
    )
    info_chart = dict()
    for r in result:
        info_chart[r.group2_inpn] = r.nb_obs
    return info_chart


def getStatsByArea(id_area):
    result = db.session.query(VmAreaStats).filter(VmAreaStats.id_area == id_area).one_or_none()
    if not result:
        raise NotFound()
    return result.as_dict()


def getAreasByType(type_code: str):
    """Get the areas with this type ('REG', 'M20', etc.)."""
    return [
        {
            "id_area": row.id_area,
            "area_code": row.area_code,
            "area_name": row.area_name,
        }
        for row in db.session.query(
            VmAreas.id_area,
            VmAreas.area_code,
            VmAreas.area_name,
        )
        .join(VmBibAreasTypes, VmBibAreasTypes.id_type == VmAreas.id_type)
        .filter(VmBibAreasTypes.type_code == type_code)
    ]


def countAreasByType(type_code: str):
    """Count the areas with this type."""
    return (
        db.session.query(func.count(VmAreas.id_area))
        .join(VmBibAreasTypes, VmBibAreasTypes.id_type == VmAreas.id_type)
        .filter(VmBibAreasTypes.type_code == type_code)
        .scalar()
    )


def getTaxonAreaByRange(cd_ref: int, area_type: str, include_children: bool = True):
    """Get the taxon-by-area data by year ranges.

    When ``include_children`` is enabled, observations from descendant taxa are
    merged with the taxon's own observations. Areas are deduplicated before
    counting so that the same ``id_area`` is not counted twice when both a
    parent taxon and one of its children are observed there.
    """
    total_mailles = countAreasByType(area_type)

    taxon_filter = VmTaxonAreaByRange.cd_ref == cd_ref
    if include_children:
        children = select(func.atlas.find_all_taxons_childs(cd_ref))
        taxon_filter = or_(
            taxon_filter,
            VmTaxonAreaByRange.cd_ref.in_(children),
        )

    # CTE area_ranges: distinct (area, range) pairs across the selected taxa.
    area_ranges = (
        select(VmTaxonAreaByRange.id_area, VmTaxonAreaByRange.id_range)
        .join(VmAreas, VmAreas.id_area == VmTaxonAreaByRange.id_area)
        .join(VmBibAreasTypes, VmBibAreasTypes.id_type == VmAreas.id_type)
        .where(
            taxon_filter,
            VmBibAreasTypes.type_code == area_type,
        )
        .distinct()
        .cte("area_ranges")
    )

    # CTE range_counts: number of distinct areas observed in each range.
    range_counts = (
        select(
            area_ranges.c.id_range,
            func.count().label("area_count"),
        )
        .group_by(area_ranges.c.id_range)
        .cte("range_counts")
    )

    # CTE first_seen: first range of each area (cumulative starts in 2000).
    first_seen = (
        select(
            area_ranges.c.id_area,
            func.min(area_ranges.c.id_range).label("id_range"),
        )
        .select_from(area_ranges)
        .join(YearRanges, YearRanges.id_range == area_ranges.c.id_range)
        .where(YearRanges.year_min.isnot(None))
        .group_by(area_ranges.c.id_area)
        .cte("first_seen")
    )

    # CTE cumul_counts: running total of new areas per first-seen range.
    cumul_counts = (
        select(
            first_seen.c.id_range,
            func.sum(func.count()).over(
                order_by=first_seen.c.id_range,
                rows=(None, 0),
            ).label("cumul"),
        )
        .group_by(first_seen.c.id_range)
        .cte("cumul_counts")
    )

    # Finally, the full query lists all ranges and joins the range area counts
    # and the cumulative counts.
    query = (
        db.session.query(
            YearRanges.year_min,
            YearRanges.year_max,
            coalesce(range_counts.c.area_count, 0).label("area_count"),
            coalesce(
                func.max(cumul_counts.c.cumul).over(
                    order_by=nulls_first(YearRanges.year_min),
                    range_=(None, 0),
                ),
                0,
            ).label("cumul"),
        )
        .select_from(YearRanges)
        .outerjoin(range_counts, range_counts.c.id_range == YearRanges.id_range)
        .outerjoin(cumul_counts, cumul_counts.c.id_range == YearRanges.id_range)
        .order_by(nulls_first(YearRanges.year_min))
    )

    return [
        {
            "year_min": row.year_min,
            "year_max": row.year_max,
            "count": row.area_count,
            "count_perc": row.area_count / total_mailles * 100,
            "cumul": int(row.cumul),
            "cumul_perc": int(row.cumul) / total_mailles * 100,
        }
        for row in query
    ]
