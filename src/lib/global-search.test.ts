import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCampusMapSearchItems,
  buildPiscineSearchItems,
  buildSquadSearchItems,
  parseWorkstationQuery,
  searchGlobalItems,
} from "./global-search.ts";

test("parseWorkstationQuery resolves valid Building 01/02 hostnames and rejects out-of-range seats", () => {
  const b1 = parseWorkstationQuery("z1r19s6");
  assert.ok(b1);
  assert.equal(b1.category, "map");
  assert.equal(b1.route, "/map?building=1&q=z1r19s6");
  assert.match(b1.subtitle, /Building 01.*R19 Seat 6/);

  const b2 = parseWorkstationQuery("Z2R4S12");
  assert.ok(b2);
  assert.equal(b2.route, "/map?building=2&q=z2r4s12");

  assert.equal(parseWorkstationQuery("z1r19s99"), null);
  assert.equal(parseWorkstationQuery("z3r1s1"), null);
});

test("buildCampusMapSearchItems indexes buildings, rows, and online seated students", () => {
  const items = buildCampusMapSearchItems([
    {
      seatId: "z1r19s6",
      building: 1,
      row: "R19",
      position: 6,
      login: "abouzerd",
      fullName: "Ayman Bouzerda",
      avatarUrl: "",
      isAuditor: true,
      updatedAt: "2026-12-13T00:00:00Z",
    },
  ]);

  assert.ok(items.some((i) => i.id === "map:building:1" && i.route === "/map?building=1"));
  assert.ok(items.some((i) => i.id === "map:building:2" && i.route === "/map?building=2"));
  assert.ok(items.some((i) => i.id === "map:row:1:R19" && i.route === "/map?building=1&q=R19"));
  assert.ok(
    items.some(
      (i) =>
        i.id === "map:occupant:z1r19s6:abouzerd" &&
        i.meta.includes("Auditor") &&
        i.route === "/map?building=1&q=z1r19s6"
    )
  );
});

test("buildPiscineSearchItems indexes tracks, subjects, exercises, and deduplicates GitHub subjects", () => {
  const items = buildPiscineSearchItems({
    discovery: {
      catalog: [
        {
          slug: "piscine-java",
          name: "Java Piscine",
          techKey: "java",
          techLabel: "Java",
          description: "",
          allCohorts: ["Cohort 5"],
          latestSession: {
            eventId: 10,
            objectId: 100,
            objectType: "piscine",
            name: "Java Piscine",
            path: "/oujda/piscine-java",
            slug: "piscine-java",
            techKey: "java",
            techLabel: "Java",
            description: null,
            status: "active",
            startDate: null,
            endDate: null,
            durationLabel: null,
            durationDays: null,
            participantCount: 40,
            currentUserEnrolled: true,
            currentUserLevel: 5,
            cohorts: ["Cohort 5"],
            attrs: null,
            registrationStart: null,
            registrationEnd: null,
            subEvents: [],
          },
          sessions: [],
          totalParticipantsAllSessions: 40,
        },
      ],
      allSessions: [],
      regularCursusCount: 1,
      capabilities: {
        peerTransactionsAccessible: true,
        peerProgressAccessible: true,
        peerResultsAccessible: true,
        programHierarchyAccessible: true,
        availabilityAccessible: true,
        registrationAccessible: true,
        pathArchiveAccessible: true,
        accessibleEntities: [],
        restrictedEntities: [],
      },
    },
    programsBySlug: {
      "piscine-java": {
        slug: "piscine-java",
        objectId: 100,
        programRoots: [
          {
            id: 200,
            key: "q1",
            name: "java-quest-01",
            type: "quest",
            index: 1,
            path: "/oujda/piscine-java/java-quest-01",
            description: null,
            attrs: null,
            validationHint: null,
            availabilityFrom: null,
            availabilityTo: null,
            xpAmount: 1000,
            userStatus: "in_progress",
            userGrade: null,
            userAttempts: 0,
            userLastActivity: null,
            children: [
              {
                id: 201,
                key: "ex1",
                name: "HelloWorld",
                type: "exercise",
                index: 1,
                path: "/oujda/piscine-java/java-quest-01/HelloWorld",
                description: null,
                attrs: null,
                validationHint: null,
                availabilityFrom: null,
                availabilityTo: null,
                xpAmount: 500,
                userStatus: "not_attempted",
                userGrade: null,
                userAttempts: 0,
                userLastActivity: null,
                children: [],
              },
            ],
          },
        ],
        programFlatCount: 2,
        programTypeCounts: { quest: 1, exercise: 1 },
        accessibleEntities: [],
        restrictedEntities: [],
      },
    },
    githubIndex: {
      branch: "master",
      fetchedAt: Date.now(),
      source: "git-tree",
      directories: [
        "subjects/HelloWorld",
        "subjects/smart-road",
        "subjects/smart-road/audit",
      ],
      filesByDirectory: {
        "subjects/HelloWorld": [{ path: "subjects/HelloWorld/README.md", type: "blob" }],
        "subjects/smart-road": [
          { path: "subjects/smart-road/README.md", type: "blob" },
          { path: "subjects/smart-road/audit/README.md", type: "blob" },
          { path: "subjects/smart-road/main.rs", type: "blob" },
          { path: "subjects/smart-road/Cargo.toml", type: "blob" },
          { path: "subjects/smart-road/lib.rs", type: "blob" },
        ],
        "subjects/smart-road/audit": [
          { path: "subjects/smart-road/audit/README.md", type: "blob" },
        ],
      },
    },
  });

  const helloItems = items.filter((i) => i.title.toLowerCase() === "helloworld");
  assert.equal(helloItems.length, 1);
  assert.equal(helloItems[0].category, "exercise");
  assert.equal(helloItems[0].route, "/piscine/piscine-java/exercise/201");

  assert.ok(items.some((i) => i.category === "subject" && i.route === "/piscine/piscine-java/subject/200"));
  assert.ok(
    items.some(
      (i) =>
        i.id === "subject:github:smart-road" &&
        i.title === "smart road" &&
        i.route === "/piscine?q=smart-road"
    )
  );
  assert.ok(!items.some((i) => i.id.includes("audit")));
});

test("searchGlobalItems ranks exact matches first, filters by category, and supports multi-token queries", () => {
  const allItems = [
    ...buildCampusMapSearchItems(),
    ...buildSquadSearchItems([
      {
        id: 77,
        projectName: "forum",
        language: "Go",
        status: "In Progress",
        currentMembers: 2,
        maxMembers: 3,
        members: [{ login: "ayman" }, { login: "sara" }],
      },
      {
        id: 88,
        projectName: "real-time-forum",
        language: "JavaScript",
        status: "Succeeded",
        currentMembers: 3,
        maxMembers: 3,
      },
    ]),
  ];

  const exactSquad = searchGlobalItems(allItems, "forum", "squad");
  assert.equal(exactSquad[0].title, "forum");
  assert.equal(exactSquad[0].route, "/squads?q=forum");

  const multiToken = searchGlobalItems(allItems, "building 02 r4", "all");
  assert.ok(multiToken.length >= 1);
  assert.equal(multiToken[0].id, "map:row:2:R4");

  const directSeat = searchGlobalItems(allItems, "z1r19s6", "all");
  assert.equal(directSeat[0].id, "map:seat:z1r19s6");
});
