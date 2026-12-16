from sqlalchemy import distinct, func, or_, select

from atlas.env import db
from atlas.modeles.entities.vmAreas import (
    VmAreas,
    VmBibAreasTypes,
    VmCorMailleRegion,
)
from atlas.modeles.entities.vmTaxons import VmTaxonAreaByRange, YearRanges
from atlas.modeles.repositories import vmAreasRepository


def getResponsabilities(cd_ref: int, include_children: bool = True):
    regions = {
        region["id_area"]: {
            "name_region": region["area_name"],
            "percentage_region": "0.00",
        }
        for region in vmAreasRepository.getAreasByType("REG")
    }

    taxon_filter = VmTaxonAreaByRange.cd_ref == cd_ref
    if include_children:
        children = select(func.atlas.find_all_taxons_childs(cd_ref))
        taxon_filter = or_(
            taxon_filter,
            VmTaxonAreaByRange.cd_ref.in_(children),
        )

    # Count distinct mailles per region across the selected taxa so that a
    # maille shared by a parent and its descendants is counted only once.
    mailles_per_region = db.session.execute(
        select(
            VmCorMailleRegion.id_region,
            func.count(distinct(VmTaxonAreaByRange.id_area)).label("num_mailles"),
        )
        .select_from(VmTaxonAreaByRange)
        .join(VmCorMailleRegion, VmCorMailleRegion.id_maille == VmTaxonAreaByRange.id_area)
        .join(VmAreas, VmAreas.id_area == VmCorMailleRegion.id_region)
        .join(VmBibAreasTypes, VmBibAreasTypes.id_type == VmAreas.id_type)
        .join(YearRanges, YearRanges.id_range == VmTaxonAreaByRange.id_range)
        .where(
            taxon_filter,
            VmBibAreasTypes.type_code == "REG",
            YearRanges.year_min.isnot(None),
        )
        .group_by(VmCorMailleRegion.id_region)
    ).all()

    total_mailles = sum(r.num_mailles for r in mailles_per_region)
    for row in mailles_per_region:
        resp = round(row.num_mailles / total_mailles * 100, 2)
        regions[row.id_region]["percentage_region"] = resp

    return list(regions.values())
