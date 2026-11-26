/**
 * Department map (alternative view to the maille map).
 */
(function () {
    if (typeof taxonDepartments === "undefined" || !taxonDepartments) {
        return;
    }

    let departmentsLayer = null;

    const departmentButton = document.getElementById("btnShowDepMap");
    const meshButton = document.getElementById("btnShowMeshMap");
    if (!departmentButton || !meshButton) {
        return;
    }

    if (taxonDepartments.length === 0) {
        // No department to display for this taxon.
        departmentButton.disabled = true;
        return;
    }

    const baseUrl = window.LANGUAGE_PREFIXED_URL_APPLICATION || "";

    /** Retrieve the department geometries from the backend. */
    function fetchGeometries(ids) {
        const url = `${baseUrl}/api/areasGeojson?ids=${ids.join(",")}`;
        return fetch(url).then((response) => {
            if (!response.ok) {
                throw new Error(`Unable to load area geometries (HTTP ${response.status})`);
            }
            return response.json();
        });
    }

    const styleDepartment = () => ({
        color: configuration.COULEUR_CONTOUR_MAILLE,
        weight: 1,
        opacity: 1,
        fillColor: getColor(5), // see mapGenerator.js for the full palette
        fillOpacity: 0.8,
    });

    const onEachDepartment = (feature, layer) => {
        const idArea = feature.properties.id_area;
        const areaName = feature.properties.area_name || "";
        layer.bindPopup(`
            <b>${areaName}</b><br>
            <a href="${baseUrl}/area/${idArea}">Voir la fiche du départment</a>
        `);
    }

    /** Remove the department layer. */
    function removeDepartmentsLayer() {
        if (departmentsLayer && map.hasLayer(departmentsLayer)) {
            map.removeLayer(departmentsLayer);
        }
        departmentsLayer = null;
    }

    /** Remove the observation layers (maille and point features). */
    function hideObservationLayers() {
        Object.values(observationsFeatureGroup).forEach((featureGroup) => {
            if (map.hasLayer(featureGroup)) {
                map.removeLayer(featureGroup);
            }
        });
        if (
            typeof currentLayer !== "undefined"
            && currentLayer
            && map.hasLayer(currentLayer)
        ) {
            map.removeLayer(currentLayer);
        }
        $("#sliderContainerWrapper").hide();
    }

    /** Restore the observation layers. */
    function restoreObservationLayer() {
        const featureGroups = Object.values(observationsFeatureGroup);
        // Only the least sensitive level is displayed by default, as in
        // createLayersSelector.
        if (featureGroups.length > 0 && !map.hasLayer(featureGroups[0])) {
            map.addLayer(featureGroups[0]);
        }
        $("#sliderContainerWrapper").show();
    }

    const departmentIds = taxonDepartments.map((area) => area.id_area);

    // Signal to other map views that this view is active or not.
    window.departmentViewActive = false;

    /** Show the departments layer. Hide maille/points map. */
    function showDepartments() {
        $("#loaderSpinner").show();
        // The department geometries are not part of the page payload: they are
        // fetched from the `/api/areasGeojson` route when the user switches to
        // this view, and cached in the browser so that a department already
        // downloaded is reused on another species sheet.
        AreaGeometryCache.getOrFetch(departmentIds, fetchGeometries)
            .then((records) => {
                // The user may have switched back to the maille view while the
                // geometries were being fetched.
                if (!departmentButton.checked) {
                    return;
                }
                const features = Object.values(records).map((record) => ({
                    type: "Feature",
                    id: record.id_area,
                    properties: {
                        id_area: record.id_area,
                        area_name: record.area_name || "",
                    },
                    geometry: record.geojson,
                }));

                window.departmentViewActive = true;
                hideObservationLayers();
                removeDepartmentsLayer();
                departmentsLayer = L.geoJson(
                    { type: "FeatureCollection", features: features },
                    { style: styleDepartment, onEachFeature: onEachDepartment },
                );
                departmentsLayer.addTo(map);
                departmentsLayer.bringToFront();
            })
            .catch((error) => console.error(error))
            .finally(() => $("#loaderSpinner").hide());
    }

    /** Show the maille/point layer. Hide departments. */
    function showMaille() {
        window.departmentViewActive = false;
        removeDepartmentsLayer();

        if (typeof displayDataByZoomLevel === "function") {
            // Fiche espèce en mode point : réafficher la couche correspondant
            // au niveau de zoom courant (points si on est zoomé, mailles sinon).
            displayDataByZoomLevel();
            $("#sliderContainerWrapper").show();
        } else {
            restoreObservationLayer();
        }
    }

    departmentButton.addEventListener("change", () => {
        if (departmentButton.checked) {
            showDepartments();
        }
    });

    meshButton.addEventListener("change", () => {
        if (meshButton.checked) {
            showMaille();
        }
    });
})();
