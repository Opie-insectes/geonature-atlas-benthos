// Define an empty species legend so that the generic map generator does not
// fail when it initialises the layer control on this page.
window.divLegendeFicheEspece = "";

(function () {
    const PANEL_ID = "mailleInfo";
    const PANEL_TITLE_ID = "maillePanelTitle";
    const LEGEND_ID = "legend-color-obs";

    const MAILLE_BASE_STYLE = {
        weight: 1,
        opacity: 1,
    };

    const MAILLE_WITH_OBS_STYLE = {
        ...MAILLE_BASE_STYLE,
        color: configuration.COULEUR_CONTOUR_MAILLE || "#202020",
        fillColor: configuration.TEMPLATE_MAIN_COLOR || "#395ca3",
        fillOpacity: 0.55,
    };

    const MAILLE_WITHOUT_OBS_STYLE = {
        ...MAILLE_BASE_STYLE,
        color: "#6c757d",
        fillColor: "#dee2e6",
        fillOpacity: 0.5,
        dashArray: "4 3",
    };

    const SELECTED_MAILLE_STYLE = {
        color: "#dc3545",
        weight: 3,
        fillOpacity: 0.85,
    };

    function getLegendSwatchStyle(style) {
        return `background: ${style.fillColor}; border: 1px ${
            style.dashArray ? "dashed" : "solid"
        } ${style.color}; opacity: ${style.fillOpacity}; width: 15px; height: 15px;`;
    }

    const WITH_OBS_SWATCH = getLegendSwatchStyle(MAILLE_WITH_OBS_STYLE);
    const WITHOUT_OBS_SWATCH = getLegendSwatchStyle(MAILLE_WITHOUT_OBS_STYLE);

    let map;
    let maillesLayer;
    let selectedMailleLayer = null;

    /** …We have React at home, honey */
    function makeElement(tag, options = {}, ...children) {
        const node = document.createElement(tag);
        const { className, text, attrs, style, ...props } = options;

        if (className) {
            node.className = className;
        }
        if (style) {
            node.style.cssText = style;
        }
        if (text !== undefined) {
            node.textContent = text;
        }

        Object.assign(node, props);
        if (attrs) {
            Object.entries(attrs).forEach(([name, value]) =>
                node.setAttribute(name, value),
            );
        }

        node.append(...children);
        return node;
    }

    /** Replace the info column elements with these. */
    function setPanelContent(...children) {
        document.getElementById(PANEL_ID).replaceChildren(...children);
    }

    /** Replace the info column with a simple alert message. */
    function setPanelMessage(
        message,
        className = "alert alert-light border mb-0",
    ) {
        setPanelContent(makeElement("div", { className, text: message }));
    }

    // -------------------------------------------------------------------------
    // Per-maille taxon tree building
    // -------------------------------------------------------------------------

    /** Update the number of obs and the last obs date of this node. */
    function updateObsInfos(node, nbObs, lastObs) {
        node.nbObs += nbObs;
        if (
            lastObs !== null &&
            (node.lastObs === null || lastObs > node.lastObs)
        ) {
            node.lastObs = lastObs;
        }
    }

    /** Create a new node (a Map object) in the taxon tree. */
    function createTreeNode(name, cdRef = null, childKey = null) {
        const node = { name, cdRef, nbObs: 0, lastObs: null };
        if (childKey) {
            node[childKey] = new Map();
        }
        return node;
    }

    /** Get or create (with a closure) a map element. */
    function getOrCreate(map, key, create) {
        if (!map.has(key)) {
            map.set(key, create());
        }
        return map.get(key);
    }

    /** Sort map elements, into an array, per values (use mapItem key function). */
    function sortedValues(map, mapItem = (item) => item) {
        return Array.from(map.values(), mapItem)
            .sort((a, b) => a.name.localeCompare(b.name, "fr"));
    }

    /** Build the taxon tree (family/genus/sp/ssp). */
    function buildTaxonTree(taxons) {
        const families = new Map();

        const getFamily = (name) =>
            getOrCreate(families, name, () => createTreeNode(name, null, "genera"));
        const getGenus = (family, name) =>
            getOrCreate(family.genera, name, () => createTreeNode(name, null, "species"));

        taxons.forEach((taxon) => {
            const rank = String(taxon.id_rang || "").trim();
            const lbNom = String(taxon.lb_nom || "").trim();
            if (!lbNom) {
                return;
            }
            if (rank === "FM") {
                return;
            }

            const family = getFamily(String(taxon.famille || "—").trim());
            const words = lbNom.split(/\s+/);
            const genusName = words[0] || "—";
            const genus = getGenus(family, genusName);
            if (rank === "GN") {
                return;
            }

            const nbObs = Number(taxon.nb_obs) || 0;
            const lastObs = Number(taxon.last_obs ?? taxon.yearmax) ?? null;
            const isSubspecies = rank === "SSES";
            const speciesName = isSubspecies ? words.slice(0, 2).join(" ") : lbNom;
            const speciesKey = isSubspecies ? taxon.cd_taxsup || speciesName : taxon.cd_ref || lbNom;

            const species = getOrCreate(
                genus.species,
                speciesKey,
                () => createTreeNode(
                    speciesName,
                    isSubspecies ? taxon.cd_taxsup : taxon.cd_ref,
                    "subspecies",
                ),
            );

            if (!isSubspecies) {
                species.name = lbNom;
                species.cdRef = taxon.cd_ref;
            } else {
                const subspeciesKey = taxon.cd_ref || lbNom;
                const subspecies = getOrCreate(
                    species.subspecies,
                    subspeciesKey,
                    () => createTreeNode(lbNom, taxon.cd_ref),
                );
                updateObsInfos(subspecies, nbObs, lastObs);
            }
            updateObsInfos(species, nbObs, lastObs);
        });

        // Build the actual tree by expanding each node into an object
        // containing the complete list of sub-taxon, sorted by name.
        return sortedValues(
            families,
            (family) => ({
                ...family,
                genera: sortedValues(
                    family.genera,
                    (genus) => ({
                        ...genus,
                        species: sortedValues(
                            genus.species,
                            (species) => ({
                                ...species,
                                subspecies: sortedValues(species.subspecies),
                            })
                        ),
                    })
                ),
            })
        );
    }

    // -------------------------------------------------------------------------
    // Render individual elements of the taxon tree
    // -------------------------------------------------------------------------

    function renderLoading() {
        setPanelContent(
            makeElement(
                "div",
                { className: "text-center py-4" },
                makeElement(
                    "div",
                    {
                        className: "spinner-border text-primary",
                        attrs: { role: "status" },
                    },
                    makeElement("span", {
                        className: "visually-hidden",
                        text: "Chargement…",
                    }),
                ),
            ),
        );
    }

    function renderEmptyMaille() {
        setPanelMessage("Aucune observation dans cette maille.");
    }

    function renderErrorMaille() {
        setPanelMessage(
            "Impossible de charger les taxons de cette maille.",
            "alert alert-danger mb-0",
        );
    }

    function renderTaxonName(taxon) {
        const name = makeElement("em", { text: taxon.name });
        if (!taxon.cdRef) {
            return name;
        }
        return makeElement(
            "a",
            {
                className: "taxon-species-link",
                href: `${window.LANGUAGE_PREFIXED_URL_APPLICATION}/taxon/${taxon.cdRef}`,
                title: "Voir la fiche espèce",
            },
            name,
        );
    }

    function renderLastObs(taxon) {
        let lastObs = Number(taxon.lastObs);
        if (lastObs)
            lastObs = Math.trunc(lastObs);
        return makeElement("span", {
            className: "taxon-last-obs",
            text: `Dernière obs. : ${lastObs ?? "—"}`,
        });
    }

    function renderObservationRow(item, className) {
        return makeElement(
            "div",
            { className },
            renderTaxonName(item),
            renderLastObs(item),
        );
    }

    function renderDetails(className, summary, children) {
        return makeElement(
            "details",
            { className, open: true },
            summary,
            ...children,
        );
    }

    function renderSummary(tagName, node, showObs = false) {
        const children = [makeElement(tagName, { text: node.name })];
        if (showObs && node.nbObs > 0 && node.lastObs !== null) {
            children.push(renderLastObs(node));
        }
        return makeElement("summary", {}, ...children);
    }

    function renderSubspeciesList(subspecies) {
        return makeElement(
            "div",
            { className: "taxon-subspecies-list" },
            ...subspecies.map((item) =>
                renderObservationRow(item, "taxon-subspecies-line"),
            ),
        );
    }

    function renderSpecies(species) {
        const children = [renderObservationRow(species, "taxon-species-line")];
        if (species.subspecies.length > 0) {
            children.push(renderSubspeciesList(species.subspecies));
        }
        return makeElement("div", { className: "taxon-species" }, ...children);
    }

    function renderGenus(genus) {
        return renderDetails(
            "taxon-genus",
            renderSummary("em", genus, true),
            [
                makeElement(
                    "div",
                    { className: "taxon-species-list" },
                    ...genus.species.map(renderSpecies),
                ),
            ]
        );
    }

    function renderFamily(family) {
        return renderDetails(
            "taxon-family",
            renderSummary("strong", family, true),
            family.genera.map(renderGenus),
        );
    }

    function renderTaxonTree(taxons) {
        const tree = buildTaxonTree(taxons || []);
        if (tree.length === 0) {
            renderEmptyMaille();
            return;
        }

        setPanelContent(
            makeElement(
                "div",
                { className: "taxon-tree" },
                ...tree.map(renderFamily),
            ),
        );
    }

    function renderLegendItem(style, label) {
        return makeElement(
            "div",
            { className: "d-flex align-items-center pb-1" },
            makeElement("div", { className: "me-2", style }),
            makeElement("div", { text: label }),
        );
    }

    // -------------------------------------------------------------------------
    // Complete map rendering
    // -------------------------------------------------------------------------

    /** Load the complete maille map. */
    function initFullTerritoryMap() {
        map = generateMap(true);

        if (!maillesGeoJson?.features) {
            $("#loaderSpinner").hide();
            return;
        }

        maillesLayer = L.geoJson(maillesGeoJson, {
            style: (feature) => getMailleStyle(feature),
            onEachFeature: (feature, layer) => {
                let name = feature.properties.area_name;
                if (!feature.properties.has_obs)
                    name += " (aucune observation)";
                layer.bindTooltip(name, { sticky: true });
                layer.on("click", () => selectMaille(feature, layer));
            },
        }).addTo(map);
        map.fitBounds(maillesLayer.getBounds(), { padding: [10, 10] });

        const legend = document.getElementById(LEGEND_ID);
        legend?.replaceChildren(
            renderLegendItem(WITH_OBS_SWATCH, "Mailles avec observations"),
            renderLegendItem(WITHOUT_OBS_SWATCH, "Mailles sans observation"),
        );

        $("#loaderSpinner").hide();
    }

    function getMailleStyle(feature, selected = false) {
        let style = feature.properties.has_obs
            ? MAILLE_WITH_OBS_STYLE
            : MAILLE_WITHOUT_OBS_STYLE;
        if (selected)
            style = { ...style, ...SELECTED_MAILLE_STYLE };
        return style;
    }

    /**
     * Upon clicking on a maille, load the taxons list and build the DOM tree.
     * Also zoom on it and apply a specific selection style (red borders).
     */
    function selectMaille(feature, layer) {
        // First, reset the current selected maille style.
        if (selectedMailleLayer && selectedMailleLayer !== layer) {
            selectedMailleLayer.setStyle(getMailleStyle(selectedMailleLayer.feature));
        }

        selectedMailleLayer = layer;
        layer.setStyle(getMailleStyle(feature, true));
        layer.bringToFront();
        map.fitBounds(layer.getBounds(), { maxZoom: 10 });

        document.getElementById(PANEL_TITLE_ID).textContent =
            `Maille ${feature.properties.area_name}`;

        if (feature.properties.has_obs) {
            loadMailleTaxons(feature.properties.id_area);
        } else {
            renderEmptyMaille();
        }
    }

    async function loadMailleTaxons(idArea) {
        renderLoading();
        try {
            const taxons = await fetchMailleTaxons(idArea);
            renderTaxonTree(taxons);
        } catch (error) {
            console.error(error);
            renderErrorMaille();
        }
    }

    function fetchMailleTaxons(idArea) {
        const queryString = new URLSearchParams({
            page: "-1",
            with_local_status: "false",
        });
        const url = window.LANGUAGE_PREFIXED_URL_APPLICATION
            + `/api/taxonListJson/area/${idArea}`
            + `?${queryString}`;

        return fetch(url)
            .then(response => response.json())
            .catch(err => console.error(err));
    }

    $(document).ready(initFullTerritoryMap);
})();
