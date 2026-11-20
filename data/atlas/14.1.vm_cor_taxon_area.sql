CREATE MATERIALIZED VIEW atlas.vm_cor_taxon_area AS
    WITH taxons AS (
        SELECT
            cd_ref,
            array_agg(id_observation) AS observations
        FROM atlas.vm_observations
        GROUP BY cd_ref
    )
    SELECT DISTINCT
        t.cd_ref,
        cas.id_area
    FROM taxons AS t
        JOIN atlas.vm_cor_area_synthese AS cas
            ON cas.id_synthese = ANY(t.observations)
    WHERE cas.is_valid_for_display IS TRUE ;

CREATE UNIQUE INDEX ON atlas.vm_cor_taxon_area
    USING btree (cd_ref, id_area);


--------------------------------------------------------------------------------
-- Pour créer des graphes avec des pas de temps précis, on va créer plusieurs
-- vues similaires à vm_cor_taxon_area mais basées sur une table de tranches
-- pluriannuelles. 🍞

-- Table des tranches temporelles à utiliser dans les autres vues.
CREATE TABLE atlas.year_ranges (
    id_range SERIAL NOT NULL,
    year_min integer DEFAULT NULL,
    year_max integer DEFAULT NULL,
    CONSTRAINT id_range_pk PRIMARY KEY (id_range)
);

INSERT INTO atlas.year_ranges (year_min, year_max) VALUES
    (NULL, 1999),
    (2000, 2004),
    (2005, 2009),
    (2010, 2014),
    (2015, 2019),
    (2020, NULL);


-- Même principe que vm_cor_taxon_area mais selon les tranches de year_ranges.
CREATE MATERIALIZED VIEW atlas.vm_cor_taxon_area_by_range AS
    WITH taxons AS (
        SELECT cd_ref, array_agg(id_observation) AS observations, id_range
        FROM atlas.vm_observations
        JOIN atlas.year_ranges yr ON
            (yr.year_min IS NULL AND EXTRACT (YEAR FROM dateobs) <= yr.year_max)
            OR (EXTRACT (YEAR FROM dateobs) BETWEEN yr.year_min AND yr.year_max)
            OR (yr.year_max IS NULL AND EXTRACT (YEAR FROM dateobs) >= yr.year_min)
        GROUP BY cd_ref, id_range
    )
    SELECT DISTINCT
        t.cd_ref,
        cas.id_area,
        yr.id_range
    FROM taxons AS t
    JOIN atlas.year_ranges yr USING (id_range)
    JOIN atlas.vm_cor_area_synthese AS cas ON cas.id_synthese = ANY(t.observations)
    WHERE cas.is_valid_for_display IS TRUE
WITH DATA;

CREATE UNIQUE INDEX ON atlas.vm_cor_taxon_area_by_range
    USING btree (cd_ref, id_area, id_range);


-- On reprend les calculs de vm_cor_taxon_area_by_range mais avec une
-- somme du cumul de zones distinctes au fil des tranches.
CREATE MATERIALIZED VIEW atlas.vm_cor_taxon_area_by_cumul AS
    -- CTE pour avoir la première année d'apparition d'une zone ;
    -- ça permet d'avoir déjà une ligne par zone.
    WITH first_seen AS (
        SELECT
            cta.cd_ref,
            a.id_type,
            cta.id_area,
            MIN(yr.year_max) AS year_max
        FROM atlas.vm_cor_taxon_area_by_range cta
        JOIN atlas.year_ranges yr USING (id_range)
        JOIN atlas.vm_l_areas a USING (id_area)
        WHERE yr.year_min IS NOT NULL
        GROUP BY cta.cd_ref, a.id_type, cta.id_area
    )
    -- Chaque ligne de first_seen est une zone distincte pour le cd_ref, donc
    -- pas besoin de refaire un calcul de distinction.
    SELECT
        cd_ref,
        id_type,
        year_max,
        COUNT(*) AS new_areas, -- nb de lignes = nb de zones distinctes
        SUM(COUNT(*)) OVER (
            -- On partitionne le nb de zones distinctes par cd_ref et id_type
            -- pour avoir la somme cumulée sur un taxon et un type de zone.
            PARTITION BY cd_ref, id_type
            ORDER BY year_max NULLS LAST
            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
        ) AS cumul_distinct_areas
    FROM first_seen
    GROUP BY cd_ref, id_type, year_max
    ORDER BY cd_ref, id_type, year_max NULLS LAST
WITH DATA;

CREATE UNIQUE INDEX ON atlas.vm_cor_taxon_area_by_cumul
    USING btree (cd_ref, id_type, year_max);


-- Calcul des responsabilités régionales.
CREATE MATERIALIZED VIEW atlas.vm_regional_responsibilities AS
    WITH mailles_per_region AS (
        SELECT cd_ref, vla.id_area, COUNT(*) AS num_mailles
        FROM atlas.vm_cor_taxon_area_by_range cta
        JOIN atlas.vm_cor_maille_region cmr ON cmr.id_maille = cta.id_area
        JOIN atlas.vm_l_areas vla ON vla.id_area = cmr.id_region
        JOIN ref_geo.bib_areas_types bat USING (id_type)
        JOIN atlas.year_ranges yr USING (id_range)
        WHERE bat.type_code = 'REG' AND yr.year_min IS NOT NULL
        GROUP BY cd_ref, vla.id_area
        ORDER BY cd_ref
    ),
    total_per_taxon AS (
        SELECT cd_ref, SUM(num_mailles) AS total
        FROM mailles_per_region
        GROUP BY cd_ref
    )
    SELECT
        cd_ref,
        mpr.id_area,
        mpr.num_mailles,
        tpt.total AS total_mailles,
        (mpr.num_mailles::numeric / tpt.total * 100)::numeric(5, 2) AS percentage
    FROM mailles_per_region mpr
    JOIN total_per_taxon tpt USING (cd_ref)
WITH DATA;

CREATE UNIQUE INDEX ON atlas.vm_regional_responsibilities
    USING btree (cd_ref, id_area);
