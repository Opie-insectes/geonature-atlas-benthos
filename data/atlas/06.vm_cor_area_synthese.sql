-- Liste des correspondances de zonage et d'observations à ignorer.
-- GeoNature a tendance à faire correspondre facilement des zonages avec des
-- observations dont la géométrie est large et simplement limitrophe. On
-- entretient une liste de correspondance à ignorer pour écarter les
-- correspondances non-souhaitées les plus visibles, notamment sur les cartes
-- départementales.
CREATE TABLE atlas.ignore_cor_area_taxon (
    cd_nom int NOT NULL,
    id_area int NOT NULL,
    CONSTRAINT ignore_cor_area_taxon_unique UNIQUE (id_area, cd_nom)
);
INSERT INTO atlas.ignore_cor_area_taxon VALUES
    (220027, 91),     -- Isoperla goertzi, Territoire de Belfort
    (220035, 93),     -- Isogenus nubecula, Hauts-de-Seine
    (220035, 95),     -- Isogenus nubecula, Val-de-Marne
    (220038, 800772), -- Besdolus imhoffi, M20 E560N6280 (Toulouse)
    (220038, 800734); -- Besdolus imhoffi, M20 E580N6260 (Toulouse)


-- Vue contenant les zonages de chaque observations, 
-- en y ajoutant une colonne "is_valid_for_display" indiquant, pour les données sensibles,
-- si leur niveau de floutage est supérieur à la taille du type de zonage 
-- (dans ce cas on ne l'affiche pas sur les fiches de ce type de zonage)

CREATE MATERIALIZED VIEW atlas.vm_cor_area_synthese as
SELECT 
    cas.id_synthese,
    cas.id_area,
    bat.id_type,
    bat.type_code,
    JSON_VALUE(syn.additional_data, '$.uuid_obs' RETURNING UUID) AS uuid_observation,
    CASE
        -- Si l'observation n'est pas sensible, tous les zonages sont valides
        WHEN (s.cd_sensitivity = '0' OR s.cd_sensitivity IS NULL) THEN TRUE
        -- Si l'observation est sensible, vérifier que le zonage est assez grand par rapport à son niveau de floutage
        WHEN ((s.cd_sensitivity != '0' AND s.cd_sensitivity IS NOT NULL) 
              AND bat.size_hierarchy >= bat_flou.size_hierarchy) THEN TRUE
        ELSE FALSE
    END AS is_valid_for_display
FROM gn_synthese.cor_area_synthese cas
JOIN ref_geo.l_areas a ON cas.id_area = a.id_area
JOIN ref_geo.bib_areas_types bat ON a.id_type = bat.id_type
JOIN atlas.vm_observations s ON cas.id_synthese = s.id_observation
JOIN atlas.vm_cor_sensitivity_area_type csat ON s.cd_sensitivity = csat.sensitivity_code
JOIN ref_geo.bib_areas_types bat_flou ON csat.area_type_code = bat_flou.type_code
JOIN gn_synthese.synthese syn USING (id_synthese)
LEFT JOIN atlas.ignore_cor_area_taxon i ON i.cd_nom = syn.cd_nom AND i.id_area = a.id_area
WHERE i IS NULL
;

CREATE UNIQUE INDEX ON atlas.vm_cor_area_synthese
    USING btree (id_synthese, id_area);

CREATE INDEX ON atlas.vm_cor_area_synthese
    USING btree (id_area);

CREATE INDEX ON atlas.vm_cor_area_synthese
    USING btree (uuid_observation);
