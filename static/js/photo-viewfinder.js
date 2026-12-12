// A local illustration for the empty scanner. These canvases never see a user's file.
(() => {
    "use strict";
    const plate = document.getElementById("landscape");
    const scene = plate.getContext("2d");
    const scan = document.getElementById("processed-landscape").getContext("2d");
    if (!scene || !scan) return;
    const {width, height} = plate;
    let seed = 912;
    function random() {
        seed = Math.imul(1664525, seed) + 1013904223 >>> 0;
        return seed / 4294967296;
    }
    const fill = (c, x, y, w, h) => {
        scene.fillStyle = c;
        scene.fillRect(x, y, w, h);
    };
    function wash(top, bottom, y, h) {
        const color = scene.createLinearGradient(0, y, 0, y + h);
        color.addColorStop(0, top);
        color.addColorStop(1, bottom);
        fill(color, 0, y, width, h);
    }
    function polygon(color, points) {
        scene.fillStyle = color;
        scene.beginPath();
        for (const [x, y] of points) scene.lineTo(x, y);
        scene.closePath();
        scene.fill();
    }
    function pine(x, y, h, color) {
        const spread = h * (.12 + random() * .1);
        fill(color, x - h * .012, y - h, h * .024, h);
        for (let j = 1; j <= 12; j++) {
            const half = spread * (.22 + j / 16) * (random() * .6 + .6);
            const b = y - h + j * h / 13;
            polygon(color, [[x, b - .16 * h], [x - half, b], [x, b - .035 * h], [x + half, b + .012 * h]]);
        }
    }
    function ridge(color, points, trees = 0) {
        for (let n = 1; n < points.length; n++) {
            const [a, u] = points[n - 1], [b, v] = points[n];
            for (let x = a; x < b; x++) {
                const y = Math.round(u + (v - u) * (x - a) / (b - a) + Math.sin(x / 4) * 1.1 + 2 * random());
                fill(color, x, y, 1, height - y);
                if (trees && random() < .31) pine(x, y + 3, random() * trees + 4, color);
            }
        }
    }
    // Sunrise, broken clouds, snow faces, then the tree line and its reflection.
    wash("#68a99c", "#ffe6a1", 0, 205);
    scene.fillStyle = "#fff1bc";
    scene.beginPath();
    scene.arc(239, 107, 65, 0, Math.PI * 2);
    scene.fill();
    for (const [x, y, w] of [[56,68,68],[207,114,71],[392,94,85],[566,40,40]]) {
        for (let i = 0; i < 32; i++) {
            fill("#ffefc76b", x + (random() - .7) * w * 2, y + Math.floor(10 * random()) * 1.5, random() * w + 2, 1.5);
        }
    }
    ridge("#94bd9e", [[0,119],[123,165],[181,131],[222,160],[307,134],[364,162],[513,94],[640,144]]);
    ridge("#528f82", [[0,127],[42,100],[128,168],[162,157],[259,207],[351,134],[370,138],[447,67],[485,109],[502,101],[580,159],[640,118]]);
    polygon("#b9d8b3", [[299,176],[351,134],[370,138],[447,67],[415,121],[432,110],[369,171],[383,144],[352,156],[356,145]]);
    polygon("#84b29b", [[445,68],[486,110],[505,101],[550,140],[501,117],[512,131],[475,112],[478,126]]);
    ridge("#286862", [[0,144],[73,162],[135,188],[165,184],[277,222],[389,177],[492,164],[564,123],[640,161]], 7);
    ridge("#124940", [[0,131],[126,211],[207,225],[249,237],[342,236],[425,216],[540,199],[640,150]], 18);
    wash("#dfdda1", "#478978", 237, height - 237);
    for (let y = 237; y < height; y += 2) {
        const drift = (random() - .5) * (y - 222) * .25;
        scene.globalAlpha = .42;
        scene.drawImage(plate, 0, 236 - (y - 237), width, 1, drift, y, width, 2);
        scene.globalAlpha = 1;
        const radius = .4 * (y - 230) + 18;
        fill("#fff3b3", 240 + (random() - .65) * radius, y, random() * radius * .85, 1);
        for (let j = 0; j < 9; j++) fill("#356d633b", random() * width, y, 4 + random() * 48, 1);
    }
    ridge("#123f38", [[0,245],[72,284],[158,297],[235,326],[338,350],[454,330],[546,299],[640,285]], 11);
    ridge("#062a28", [[0,277],[69,305],[164,348],[304,380],[396,374],[550,311],[640,263]], 33);
    for (const [x,y,h] of [[9,301,144],[57,312,224],[96,320,151],[138,346,90],[507,330,127],[551,307,176],[618,292,214]]) {
        pine(x, y, h, "#062a28");
    }

    // A two-tone ordered dither makes the moving edge read like a scanner.
    const pixels = scene.getImageData(0, 0, width, height);
    const out = scan.createImageData(width, height);
    const bayer = [0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5];
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = 4 * (y * width + x);
            const luma = pixels.data[i] * .25 + pixels.data[i+1] * .65 + pixels.data[i+2] * .1;
            const threshold = bayer[(x >> 1 & 3) + 4 * (y >> 1 & 3)];
            const intensity = Math.max(0, (luma - 20) / 235);
            const v = (intensity * .65 + (intensity * 16 > threshold ? .35 : 0)) * (y % 4 === 0 ? .68 : 1);
            out.data[i] = 5 + 85 * v;
            out.data[i+1] = 31 + 212 * v;
            out.data[i+2] = 24 + 142 * v;
            out.data[i+3] = 255;
        }
    }
    scan.putImageData(out, 0, 0);
})();
