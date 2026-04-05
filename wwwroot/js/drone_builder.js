window.DroneApp = {
    engine: null,
    scene: null,
    canvas: null,
    inputMap: {},
    droneRoot: null,
    moveSpeed: 0.12,
    rotateSpeed: 0.03,
    shadowGenerator: null,
    initialY: 0,
    lastDronePosition: new BABYLON.Vector3.Zero(),
    camera: null,
    materialsCache: new Map(),

    init: async function (canvasId) {
        this.canvas = document.getElementById(canvasId);
        this.engine = new BABYLON.Engine(this.canvas, true);
        this.scene = new BABYLON.Scene(this.engine);
        this.scene.clearColor = new BABYLON.Color4(0.4, 0.6, 0.9, 1);
        this.scene.collisionsEnabled = true;

        this.camera = new BABYLON.ArcRotateCamera("camera", -Math.PI / 1.7, Math.PI / 3, 10, BABYLON.Vector3.Zero(), this.scene);
        this.camera.attachControl(this.canvas, true);
        this.camera.lowerRadiusLimit = 3;
        this.camera.upperRadiusLimit = 50;
        this.camera.wheelPrecision = 30;
        this.camera.panningSensibility = 1000;

        this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());

        // Skybox
        const skybox = BABYLON.MeshBuilder.CreateBox("skyBox", { size: 1000.0 }, this.scene);
        const skyboxMaterial = new BABYLON.StandardMaterial("skyBox", this.scene);
        skyboxMaterial.backFaceCulling = false;
        skyboxMaterial.reflectionTexture = new BABYLON.CubeTexture("https://www.babylonjs-playground.com/textures/skybox", this.scene);
        skyboxMaterial.reflectionTexture.coordinatesMode = BABYLON.Texture.SKYBOX_MODE;
        skyboxMaterial.diffuseColor = new BABYLON.Color3(0, 0, 0);
        skyboxMaterial.specularColor = new BABYLON.Color3(0, 0, 0);
        skybox.material = skyboxMaterial;
        skybox.isPickable = false;

        // Lighting
        const hemi = new BABYLON.HemisphericLight("hemi", new BABYLON.Vector3(0, 1, 0), this.scene);
        hemi.intensity = 0.7;
        
        const sun = new BABYLON.DirectionalLight("sun", new BABYLON.Vector3(-1, -2, -1), this.scene);
        sun.position = new BABYLON.Vector3(20, 40, 20);
        sun.intensity = 1.3;

        this.shadowGenerator = new BABYLON.ShadowGenerator(1024, sun);
        this.shadowGenerator.useBlurExponentialShadowMap = true;
        this.shadowGenerator.blurKernel = 32;

        const glow = new BABYLON.GlowLayer("glow", this.scene);
        glow.intensity = 0.5;

        // Input
        this.scene.actionManager = new BABYLON.ActionManager(this.scene);
        this.scene.actionManager.registerAction(new BABYLON.ExecuteCodeAction(BABYLON.ActionManager.OnKeyDownTrigger, (evt) => {
            this.inputMap[evt.sourceEvent.key.toLowerCase()] = true;
        }));
        this.scene.actionManager.registerAction(new BABYLON.ExecuteCodeAction(BABYLON.ActionManager.OnKeyUpTrigger, (evt) => {
            this.inputMap[evt.sourceEvent.key.toLowerCase()] = false;
        }));

        this.createFloor();
        await this.loadDrone();
        
        if (this.droneRoot) {
            this.lastDronePosition = this.droneRoot.position.clone();
            this.camera.setTarget(this.droneRoot.position);
        }

        this.engine.runRenderLoop(() => {
            this.updateControls();
            this.scene.render();
        });

        window.addEventListener("resize", () => {
            this.engine.resize();
        });
    },

    dispose: function () {
        if (this.engine) {
            this.engine.stopRenderLoop();
            this.scene.dispose();
            this.engine.dispose();
            this.engine = null;
        }
    },

    createFloor: function () {
        const gridSize = 4;
        const totalSize = 25; 
        let tiles = [];
        
        const floorMat = new BABYLON.StandardMaterial("floorMat", this.scene);
        floorMat.diffuseColor = new BABYLON.Color3(0.15, 0.15, 0.15);
        floorMat.specularColor = new BABYLON.Color3(0.2, 0.2, 0.2);
        floorMat.bumpTexture = new BABYLON.Texture("https://www.babylonjs-playground.com/textures/rockn.png", this.scene);
        floorMat.bumpTexture.uScale = 2;
        floorMat.bumpTexture.vScale = 2;

        for (let x = -totalSize/2; x < totalSize/2; x++) {
            for (let z = -totalSize/2; z < totalSize/2; z++) {
                const slab = BABYLON.MeshBuilder.CreateBox("slab", { width: gridSize * 0.98, height: 0.2, depth: gridSize * 0.98 }, this.scene);
                slab.position.set(x * gridSize, -0.1, z * gridSize);
                tiles.push(slab);
            }
        }

        const mergedFloor = BABYLON.Mesh.MergeMeshes(tiles, true, true, undefined, false, true);
        mergedFloor.material = floorMat;
        mergedFloor.receiveShadows = true;
        mergedFloor.isPickable = false;
    },

    getMaterial: function (colorHex, type) {
        const key = `${colorHex}_${type}`;
        if (this.materialsCache.has(key)) return this.materialsCache.get(key);

        const mat = new BABYLON.StandardMaterial(key, this.scene);
        const color = BABYLON.Color3.FromHexString(colorHex);
        
        if (type === "Glow") {
            mat.emissiveColor = color;
            mat.diffuseColor = BABYLON.Color3.Black();
        } else if (type === "Glass") {
            mat.diffuseColor = color;
            mat.alpha = 0.5;
            mat.specularColor = new BABYLON.Color3(1, 1, 1);
        } else {
            mat.diffuseColor = color;
            mat.specularColor = new BABYLON.Color3(0.5, 0.5, 0.5);
        }

        this.materialsCache.set(key, mat);
        return mat;
    },

    loadDrone: async function () {
        try {
            const response = await fetch('data/rust_drone.json');
            const data = await response.json();
            this.buildDrone(data);
        } catch (error) {
            console.error("Error loading drone JSON:", error);
        }
    },

    buildDrone: function (data) {
        // Initial setup
        this.droneRoot = new BABYLON.TransformNode("drone_root", this.scene);
        const partsMap = new Map();

        // 1. Create all meshes and materials
        data.Parts.forEach(part => {
            let mesh;
            const options = { width: part.Scale[0], height: part.Scale[1], depth: part.Scale[2] };
            switch (part.Shape) {
                case "Box": mesh = BABYLON.MeshBuilder.CreateBox(part.Id, options, this.scene); break;
                case "Sphere": mesh = BABYLON.MeshBuilder.CreateSphere(part.Id, { diameterX: part.Scale[0], diameterY: part.Scale[1], diameterZ: part.Scale[2] }, this.scene); break;
                case "Cylinder": mesh = BABYLON.MeshBuilder.CreateCylinder(part.Id, { diameter: part.Scale[0], height: part.Scale[1] }, this.scene); break;
                case "Cone": mesh = BABYLON.MeshBuilder.CreateCylinder(part.Id, { diameterTop: 0, diameterBottom: part.Scale[0], height: part.Scale[1] }, this.scene); break;
                default: mesh = BABYLON.MeshBuilder.CreateBox(part.Id, { size: 0.1 }, this.scene);
            }
            mesh.position = new BABYLON.Vector3(part.Position[0], part.Position[1], part.Position[2]);
            mesh.rotation = new BABYLON.Vector3(BABYLON.Tools.ToRadians(part.Rotation[0]), BABYLON.Tools.ToRadians(part.Rotation[1]), BABYLON.Tools.ToRadians(part.Rotation[2]));
            mesh.material = this.getMaterial(part.ColorHex, part.Material);
            mesh.isVisible = false; 
            partsMap.set(part.Id, mesh);
        });

        // 2. Build hierarchy
        data.Parts.forEach(part => {
            const mesh = partsMap.get(part.Id);
            if (part.ParentId && partsMap.has(part.ParentId)) {
                mesh.parent = partsMap.get(part.ParentId);
            }
        });

        // 3. Force matrix computation so absolute transforms are accurate
        this.scene.render(); 

        const solidBucket = [];
        const glowBucket = [];
        const glassBucket = [];

        // 4. Detach meshes from hierarchy but keep WORLD position/rotation
        data.Parts.forEach(part => {
            const mesh = partsMap.get(part.Id);
            // setParent(null) in Babylon maintains world transform!
            mesh.setParent(null);
            mesh.isVisible = true;

            const type = (part.Material || "").toLowerCase();
            if (type.includes("glow")) glowBucket.push(mesh);
            else if (type.includes("glass")) glassBucket.push(mesh);
            else solidBucket.push(mesh);
        });

        // 5. Merge each bucket. true for multiMultiMaterials to preserve individual part colors
        const mergeGrouping = (bucket, name) => {
            if (bucket.length === 0) return null;
            const merged = BABYLON.Mesh.MergeMeshes(bucket, true, true, undefined, false, true);
            if (merged) {
                merged.name = name;
                merged.parent = this.droneRoot;
                if (this.shadowGenerator) this.shadowGenerator.addShadowCaster(merged);
                merged.receiveShadows = true;
            }
            return merged;
        };

        const mergedSolid = mergeGrouping(solidBucket, "drone_solid");
        const mergedGlow = mergeGrouping(glowBucket, "drone_glow");
        const mergedGlass = mergeGrouping(glassBucket, "drone_glass");

        // 6. Center the droneRoot on the main chassis but offset the content back to origin
        const mainChassisPart = data.Parts.find(p => p.Id === "main_chassis");
        if (mainChassisPart) {
            this.initialY = mainChassisPart.Position[1];
            // Find world position of the chassis (it's unparented now, so position = absolutePosition)
            const chassisPos = partsMap.get("main_chassis")?.position || new BABYLON.Vector3(0,0,0);
            
            // Move the root to where the chassis was
            this.droneRoot.position.copyFrom(chassisPos);
            
            // Offset the merged meshes so they are LOCAL to the root
            const children = this.droneRoot.getChildMeshes();
            children.forEach(m => {
                m.position.subtractInPlace(chassisPos);
            });
        }

        // Add searchlight
        const searchlight = new BABYLON.SpotLight("searchlight", new BABYLON.Vector3(0, 0, 0.5), new BABYLON.Vector3(0, -0.5, 1), Math.PI / 3, 2, this.scene);
        searchlight.parent = this.droneRoot;
        searchlight.intensity = 5.0;
        searchlight.range = 20;
        searchlight.diffuse = new BABYLON.Color3(1, 1, 0.8);
    },

    updateControls: function () {
        if (!this.droneRoot) return;
        const ratio = this.scene.getAnimationRatio() || 1;

        if (this.inputMap["w"]) this.droneRoot.translate(BABYLON.Axis.Z, this.moveSpeed * ratio, BABYLON.Space.LOCAL);
        if (this.inputMap["s"]) this.droneRoot.translate(BABYLON.Axis.Z, -this.moveSpeed * 0.5 * ratio, BABYLON.Space.LOCAL);
        if (this.inputMap["a"]) this.droneRoot.rotate(BABYLON.Axis.Y, -this.rotateSpeed * ratio, BABYLON.Space.LOCAL);
        if (this.inputMap["d"]) this.droneRoot.rotate(BABYLON.Axis.Y, this.rotateSpeed * ratio, BABYLON.Space.LOCAL);

        const time = Date.now() * 0.002;
        const drift = Math.sin(time) * 0.1;
        this.droneRoot.position.y = this.initialY + drift;

        const delta = this.droneRoot.position.subtract(this.lastDronePosition);
        this.camera.target.addInPlace(delta);
        this.lastDronePosition.copyFrom(this.droneRoot.position);
    }
};
