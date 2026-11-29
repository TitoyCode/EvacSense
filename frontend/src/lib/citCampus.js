import { normalizeNode } from './mapGeometry.js';

export const B1_NAME = 'Dr. Nicolas G. Escario Sr. Building';
export const isB1 = name => name === B1_NAME || name === 'NGE Building';

// Positions are the labels on the photographed directory, in image pixels.
export const citBuildings = [
  ['B1', B1_NAME, 648, 1151],
  ['B2', 'Don Rodolfo T. Lizares Sr. Building', 557, 1013],
  ['B3', 'Learning Resource and Activity Center', 425, 927],
  ['B4', 'T-Rooms', 415, 880],
  ['B5', 'Satellite School Canteen', 351, 1198],
  ['B6', 'Allied Engineering Building', 283, 1098],
  ['B7', 'Chemical Engineering Building', 214, 858],
  ['B7a', 'Electrical Power House', 229, 923],
  ['B8', 'Mechanical Engineering Building', 161, 728],
  ['B9', 'Don Simplicio A. Lizares Sr. Building', 254, 776],
  ['B10', 'Mining Engineering Building', 136, 654],
  ['B11', 'School Gymnasium', 152, 555],
  ['B12', 'Elementary Pupils Activity Center', 405, 555],
  ['B13', 'Elementary Department Building', 356, 510],
  ['B14', 'Elementary Waiting Shed', 330, 386],
  ['B15', 'Elementary Guidance Building', 485, 523],
  ['B16', 'Elementary Department Office', 524, 539],
  ['B17', 'New Academic Building', 633, 746],
  ['B18', 'Main School Canteen', 450, 624],
  ['B19', 'Covered Court', 323, 681],
  ['B20', 'G-Lecture Rooms & GSmart Classrooms', 310, 850],
  ['B21', 'Physical Education Dressing Room', 238, 656],
  ['B22', 'Front Gate Guard House', 680, 1171],
  ['B23', 'Food Innovation Center', 506, 691],
  ['B24', 'High School Canteen', 243, 533],
  ['B25', 'Maintenance Stockroom', 123, 615],
  ['B26', 'Back Gate Guard House', 360, 332],
  ['B27', 'Community Extension Service Training Center', 329, 402],
  ['B28', 'Back Gate Motorcycle Parking Area', 323, 359],
  ['B29', 'Athletes’ Quarters', 299, 414],
  ['B30', 'Motorcycle Parking Lot and STP Area', 551, 1149],
  ['B31', 'Flair Tending Area', 665, 787],
  ['B32', 'Gym Powerhouse', 296, 476],
  ['B33', 'Physics Laboratories', 388, 859],
  ['B34', 'Gregorio L. Escario Building', 621, 848],
  ['B35', 'Gregorio L. Escario Building Powerhouse', 633, 777],
  ['B36', 'School Bus Garage', 291, 643],
  ['B37', 'Front Gate Isolation Room', 717, 1143],
  ['B38', 'Elementary Canteen', 485, 559],
  ['B39', 'G-Link Rooms', 265, 455],
].map(([id, name, x, y]) => ({ id, name, x, y }));

// Room bounds traced from the posted plans, in source-image pixels.
const b1FloorPlans = {
  1: { label: 'Ground floor', registration: [538, 715, 724, 1208], rooms: [
    ['ROOM-101', 'Computer Laboratory 101', 762, 1078, 927, 1200],
    ['ROOM-102', 'Computer Laboratory 102', 762, 947, 928, 1071],
    ['ROOM-103', 'Computer Laboratory 103', 762, 815, 929, 942],
    ['ROOM-104', 'Computer Laboratory 104', 762, 681, 931, 810],
    ['ROOM-105', 'Computer Laboratory 105', 762, 544, 932, 675],
    ['ROOM-106', 'College of Computer Studies 106', 549, 545, 721, 674],
    ['ROOM-107', 'RDCO / ITSO and Conference Room 107', 323, 685, 492, 946],
    ['ROOM-108', 'Case Room 108', 327, 952, 496, 1206],
  ] },
  2: { label: 'Second floor', registration: [505, 480, 777, 1127], rooms: [
    ['ROOM-201', 'Computer Laboratory 201', 832, 993, 1080, 1183],
    ['ROOM-202', 'Computer Laboratory 202', 831, 802, 1076, 986],
    ['ROOM-203', 'Computer Laboratory 203', 829, 614, 1071, 795],
    ['ROOM-204', 'Computer Laboratory 204', 828, 428, 1068, 607],
    ['ROOM-205', 'Computer Laboratory 205', 826, 248, 1065, 421],
    ['ROOM-206', 'Computer Studies Faculty Office 206', 535, 255, 772, 427],
    ['ROOM-207', 'eLearning Competency & Research Center 207', 226, 440, 448, 611],
  ] },
  3: { label: 'Third floor', registration: [496, 373, 827, 507], rotated: true, rooms: [
    ['ROOM-301', 'Lecture Room 301', 761, 214, 856, 343],
    ['ROOM-302', 'Nursing Laboratory 302', 661, 214, 757, 342],
    ['ROOM-303', 'Nursing Laboratory 303', 563, 215, 658, 342],
    ['ROOM-304', 'Technical Support Group Office 304', 465, 216, 559, 343],
    ['ROOM-305', 'Nursing Laboratory 305', 367, 217, 461, 344],
    ['ROOM-306', 'Technical Support Group 306', 371, 374, 468, 494],
    ['ROOM-307', 'CNAHS Faculty Room 2 (307)', 476, 543, 570, 657],
    ['ROOM-308', 'Microbiology & Parasitology Room 308', 576, 540, 710, 655],
    ['ROOM-309', 'Human Anatomy & Physiology Lab 309', 716, 538, 854, 653],
  ] },
  4: { label: 'Fourth floor', registration: [521, 403, 835, 531], rotated: true, rooms: [
    ['ROOM-4-OR', 'Operating Room', 395, 329, 455, 387],
    ['ROOM-4-WARD', 'Ward', 528, 291, 764, 377],
    ['ROOM-4-AMPHITHEATER', 'Amphitheater 1', 773, 255, 865, 376],
    ['ROOM-4-CON', 'College of Nursing Office', 401, 407, 491, 519],
    ['ROOM-4-CNAHS', 'CNAHS Faculty Room 1', 497, 559, 606, 673],
    ['ROOM-4-SKILLS', 'Nursing Skills Laboratory', 613, 560, 852, 670],
  ] },
};

// Corridors and landings used for the 3D reference only. Route verification
// still uses the separate graph and coordinate system saved by the operator.
const b1Passages = {
  1: [
    ['CORRIDOR-B1-E1', 'Laboratory corridor', 725, 485, 761, 1260],
    ['CORRIDOR-B1-W1', 'West corridor', 499, 680, 538, 1210],
    ['CORRIDOR-B1-N1', 'Cross-corridor by Room 106', 539, 680, 725, 714],
    ['CORRIDOR-B1-S1', 'Ground-floor exit concourse', 500, 1210, 755, 1335],
    ['CORRIDOR-B1-EXIT1', 'Exit passage toward CIT Field', 308, 1214, 500, 1270],
    ['STAIR-B1-N1', 'Stair landing by Room 106', 484, 535, 547, 678],
    ['STAIR-B1-M1', 'Main ground-floor stair landing', 584, 1211, 643, 1332],
    ['STAIR-B1-W1', 'West exit stairs', 494, 1212, 541, 1290],
  ],
  2: [
    ['CORRIDOR-B1-E2', 'Laboratory corridor', 778, 166, 826, 1283],
    ['CORRIDOR-B1-W2', 'West corridor', 451, 437, 504, 1180],
    ['CORRIDOR-B1-N2', 'Cross-corridor by Room 206', 503, 434, 778, 480],
    ['CORRIDOR-B1-S2', 'South cross-corridor', 450, 1128, 826, 1183],
    ['STAIR-B1-N2', 'Stair landing by Room 206', 453, 251, 530, 433],
    ['STAIR-B1-M2', 'Main second-floor stair landing', 507, 1190, 652, 1363],
    ['STAIR-B1-E2', 'Stairs by the restrooms', 831, 1287, 1091, 1376],
  ],
  3: [
    ['CORRIDOR-B1-N3', 'Laboratory corridor', 356, 344, 859, 373],
    ['CORRIDOR-B1-S3', 'South cross-corridor', 474, 507, 855, 538],
    ['CORRIDOR-B1-W3', 'Corridor by Room 306', 470, 374, 496, 537],
    ['CORRIDOR-B1-E3', 'Corridor by main stairs', 827, 374, 855, 533],
    ['STAIR-B1-M3', 'Main third-floor stair landing', 856, 430, 952, 505],
    ['STAIR-B1-W3', 'Stair landing by Room 306', 373, 501, 471, 537],
    ['STAIR-B1-E3', 'Stairs by the restrooms', 912, 200, 954, 351],
  ],
  4: [
    ['CORRIDOR-B1-N4', 'Ward corridor', 392, 380, 858, 403],
    ['CORRIDOR-B1-S4', 'Nursing laboratory corridor', 497, 531, 851, 558],
    ['CORRIDOR-B1-W4', 'Corridor by College of Nursing', 492, 404, 521, 554],
    ['CORRIDOR-B1-E4', 'Corridor by main stairs', 835, 403, 858, 550],
    ['STAIR-B1-M4', 'Main fourth-floor stair landing', 857, 455, 950, 528],
    ['STAIR-B1-W4', 'Stair landing by College of Nursing', 399, 524, 493, 562],
  ],
};

export const b1Floors = Object.keys(b1FloorPlans).map(Number);
export const b1FloorName = floor => b1FloorPlans[floor]?.label ?? `Floor ${floor}`;
const atrium = [[20, 9], [34, 9], [34, 41], [20, 41]];
export const b1Voids = Object.fromEntries(b1Floors.map(floor => [floor, atrium]));

function traceSpace(floor, [id, name, left, top, right, bottom]) {
  const { registration: [x1, y1, x2, y2], rotated } = b1FloorPlans[floor];
  const position = (px, py) => {
    const x = (px - x1) / (x2 - x1);
    const y = (py - y1) / (y2 - y1);
    return rotated ? [34 - 14 * y, 9 + 32 * x] : [20 + 14 * x, 9 + 32 * y];
  };
  const [ax, ay] = position(left, top);
  const [bx, by] = position(right, bottom);
  return normalizeNode({ id, name, floor, building: B1_NAME,
    xMin: Math.min(ax, bx), xMax: Math.max(ax, bx),
    yMin: Math.min(ay, by), yMax: Math.max(ay, by),
    shortLabel: ({ 'ROOM-4-OR': 'OR', 'ROOM-4-WARD': 'WARD', 'ROOM-4-AMPHITHEATER': 'AMPH', 'ROOM-4-CON': 'CON',
      'ROOM-4-CNAHS': 'CNAHS', 'ROOM-4-SKILLS': 'SKILLS' })[id],
  });
}

export const b1ReferenceNodes = b1Floors.flatMap(floor =>
  [...b1FloorPlans[floor].rooms, ...b1Passages[floor]].map(space => traceSpace(floor, space)));

// Overall footprints are approximate outlines from the campus directory. All
// facilities use illustrative massing because the sign provides no heights.
const campusSizes = [
  [112, 136], [265, 218], [250, 115], [206, 24], [43, 18], [51, 252], [35, 79], [53, 42],
  [53, 141], [50, 118], [43, 39], [102, 112], [47, 28], [263, 29], [14, 15], [36, 25],
  [27, 42], [211, 60], [69, 47], [93, 58], [104, 31], [41, 55], [16, 18], [31, 65],
  [32, 34], [33, 31], [22, 15], [20, 16], [19, 19], [31, 27], [43, 19], [19, 14],
  [32, 20], [91, 28], [51, 198], [22, 18], [42, 24], [20, 16], [34, 19], [103, 20],
];
const campusPolygons = {
  B1: [[559, 1127], [605, 1103], [625, 1113], [650, 1101], [687, 1180], [599, 1254]],
  B2: [[288, 968], [528, 918], [588, 1074], [331, 1160], [319, 1121], [536, 1051], [516, 979], [306, 1039]],
  B3: [[274, 899], [516, 846], [544, 923], [300, 990]],
  B11: [[101, 516], [196, 493], [221, 602], [122, 633]],
  B17: [[530, 646], [561, 648], [580, 698], [749, 750], [742, 800], [543, 736]],
};
const siteCoordinate = ([x, y]) => [(x - 45) / 14, (y - 305) / 14];

// The road and path traces are aligned with the existing directory footprints.
// The campus coordinate system stays fixed so previously placed pins still line up.
const citCampusRoads = [
  ['N. Bacalso Avenue', 'road', 2.1, [[598, 1270], [634, 1244], [689, 1200], [737, 1161]]],
  ['Drive by the covered court', 'road', 1.35, [[172, 642], [203, 632], [218, 623], [235, 614], [255, 608], [275, 606], [297, 607],
    [318, 612], [338, 620], [355, 633], [371, 650], [383, 672], [392, 700], [400, 732], [410, 770], [419, 803], [429, 826], [441, 838]]],
  ['Driveway turn by the courts', 'road', 1.1, [[499, 641], [487, 642], [458, 656], [439, 664], [427, 675], [423, 687], [427, 707],
    [436, 740], [444, 776], [451, 808], [454, 829], [450, 835], [441, 838]]],
  ['Front gate approach', 'path', .88, [[690, 1181], [694, 1172], [667, 1122], [642, 1069], [614, 1014], [592, 954], [572, 895],
    [554, 834], [538, 776], [521, 718], [506, 667], [497, 632], [486, 603], [472, 592]]],
  ['Path by the engineering buildings', 'path', .74, [[172, 642], [186, 677], [199, 718], [215, 757], [227, 799], [242, 844], [258, 893],
    [271, 944], [286, 993], [299, 1044], [314, 1095], [327, 1148], [342, 1195]]],
  ['Elementary courtyard paths', 'path', .71, [[203, 632], [211, 616], [224, 592], [245, 567], [272, 569], [310, 576], [361, 579],
    [415, 584], [445, 587], [472, 592]]],
  ['Back gate approach', 'path', .88, [[351, 336], [356, 372], [359, 413], [362, 453], [362, 493]]],
  ['Elementary building passage', 'path', .7, [[359, 528], [363, 552], [361, 579]]],
  ['Path by the front parking area', 'path', .78, [[342, 1195], [387, 1190], [431, 1181], [482, 1168], [528, 1155], [574, 1140],
    [615, 1114], [642, 1069]]],
  ['Passage by the academic building', 'path', .72, [[441, 838], [455, 837], [479, 830], [508, 821], [536, 815], [554, 834]]],
].map(([name, kind, width, points]) => ({ name, kind, width, points: points.map(siteCoordinate) }));

export const campusRoads = directory => directory.legacyCit ? citCampusRoads : directory.roads ?? [];
export const campusCheckpoints = nodes => nodes.filter(node => node.id.startsWith('EXIT-') &&
  Number.isFinite(node.campusPosition?.x) && Number.isFinite(node.campusPosition?.y));

export const routeCampusCheckpoint = (route, nodes) =>
  route?.campusHandoff?.checkpointId ? campusCheckpoints(nodes).find(node => node.id === route.campusHandoff.checkpointId) : undefined;

export const campusModelNodes = citBuildings.map((building, index) => {
  const { id, name, x, y } = building;
  const [w, h] = campusSizes[index];
  const footprint = (campusPolygons[id] ||
    [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]]).map(siteCoordinate);
  const xs = footprint.map(point => point[0]), ys = footprint.map(point => point[1]);
  const type = ['B28', 'B30', 'B31'].includes(id) ? 'corridor' : 'room';
  return { id, name, type, floor: 1, building: 'CIT University', valid: true, shortLabel: id, footprint,
    xMin: Math.min(...xs), xMax: Math.max(...xs), yMin: Math.min(...ys), yMax: Math.max(...ys) };
});

export const citReferenceDirectory = {
  name: 'CIT University campus',
  legacyCit: true,
  buildings: campusModelNodes,
  roads: citCampusRoads,
  references: {
    B1: { aliases: ['NGE Building'], nodes: b1ReferenceNodes,
      floorNames: Object.fromEntries(b1Floors.map(floor => [floor, b1FloorName(floor)])), floorVoids: b1Voids },
  },
};
