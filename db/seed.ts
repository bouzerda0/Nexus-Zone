import { faker } from "@faker-js/faker";
import { getDb } from "../server/queries/connection";
import * as schema from "./schema";
import { eq, not, sql } from "drizzle-orm";

async function seed() {
  console.log("🌱 Seeding database...");
  const db = getDb();

  // 1. Protect the primary admin account
  const [admin] = await db.select().from(schema.users).where(eq(schema.users.login, "abouzerd"));
  const adminId = admin?.id;

  if (adminId) {
    console.log(`🛡️ Found admin user 'abouzerd' (ID: ${adminId}). Preserving account data...`);
  } else {
    console.warn("⚠️ Admin user 'abouzerd' not found. Seed will clear all existing dummy data.");
  }

  console.log("🧹 Clearing old dummy data...");
  
  // PostgreSQL handles cascading deletes via constraints; no need for
  // FOREIGN_KEY_CHECKS.  Delete in dependency order (children first).
  if (adminId) {
     await db.delete(schema.eatsOrderItems).where(not(eq(schema.eatsOrderItems.userId, adminId)));
     await db.delete(schema.eatsOrderSessions).where(not(eq(schema.eatsOrderSessions.hostId, adminId)));
     await db.delete(schema.habitatBookings).where(not(eq(schema.habitatBookings.userId, adminId)));
     await db.delete(schema.habitatListings).where(not(eq(schema.habitatListings.hostId, adminId)));
     await db.delete(schema.habitatProfiles).where(not(eq(schema.habitatProfiles.userId, adminId)));
     await db.delete(schema.habitatRequests).where(not(eq(schema.habitatRequests.userId, adminId)));
     await db.delete(schema.habitatPosts).where(not(eq(schema.habitatPosts.userId, adminId)));
     await db.delete(schema.forumPollVotes).where(not(eq(schema.forumPollVotes.userId, adminId)));
     await db.delete(schema.forumPollOptions);
     await db.delete(schema.forumPolls);
     await db.delete(schema.forumComments).where(not(eq(schema.forumComments.userId, adminId)));
     await db.delete(schema.forumPosts).where(not(eq(schema.forumPosts.userId, adminId)));
     await db.delete(schema.transitBookings).where(not(eq(schema.transitBookings.userId, adminId)));
     await db.delete(schema.transitPosts).where(not(eq(schema.transitPosts.userId, adminId)));
     await db.delete(schema.arenaMatchPlayers).where(not(eq(schema.arenaMatchPlayers.userId, adminId)));
     await db.delete(schema.arenaMatches).where(not(eq(schema.arenaMatches.userId, adminId)));
     await db.delete(schema.profiles).where(not(eq(schema.profiles.userId, adminId)));
     await db.delete(schema.users).where(not(eq(schema.users.id, adminId)));
  } else {
     await db.delete(schema.eatsOrderItems);
     await db.delete(schema.eatsOrderSessions);
     await db.delete(schema.habitatBookings);
     await db.delete(schema.habitatListings);
     await db.delete(schema.habitatProfiles);
     await db.delete(schema.habitatRequests);
     await db.delete(schema.habitatPosts);
     await db.delete(schema.forumPollVotes);
     await db.delete(schema.forumPollOptions);
     await db.delete(schema.forumPolls);
     await db.delete(schema.forumComments);
     await db.delete(schema.forumPosts);
     await db.delete(schema.transitBookings);
     await db.delete(schema.transitPosts);
     await db.delete(schema.arenaMatchPlayers);
     await db.delete(schema.arenaMatches);
     await db.delete(schema.profiles);
     await db.delete(schema.users);
  }

  console.log("👥 Generating 20 realistic users...");
  const fakeUserIds: number[] = [];

  for (let i = 0; i < 20; i++) {
    const firstName = faker.person.firstName();
    const lastName = faker.person.lastName();
    const login = `${firstName.toLowerCase()}.${lastName.toLowerCase()}`.replace(/[^a-z.]/g, '');
    const intraId = faker.number.int({ min: 100000, max: 999999 });
    const skillsList = faker.helpers.arrayElements(["React", "Node.js", "Go", "Docker", "Python", "TypeScript", "SQL", "Rust", "C++", "Next.js", "TailwindCSS"], { min: 2, max: 5 });
    
    // Insert user — PostgreSQL returns inserted row via .returning()
    const [userRow] = await db.insert(schema.users).values({
      intraId,
      login,
      email: `${login}@student.1337.ma`,
      avatarUrl: `https://api.dicebear.com/7.x/avataaars/svg?seed=${login}`,
      role: "user",
      bio: faker.person.jobTitle(),
      githubUrl: `https://github.com/${login}`,
      linkedinUrl: `https://linkedin.com/in/${login}`,
      skills: JSON.stringify(skillsList),
    }).returning({ id: schema.users.id });
    
    const userId = userRow.id;
    fakeUserIds.push(userId);
    
    // Insert profile
    await db.insert(schema.profiles).values({
      userId,
      bio: faker.lorem.paragraph(),
      phone: faker.phone.number().slice(0, 20),
      location: "Oujda, Morocco",
    });
  }

  console.log(`✅ Created ${fakeUserIds.length} users and profiles.`);

  console.log("📝 Generating 30+ Forum Posts & Polls...");
  const postIds: number[] = [];
  
  for (let i = 0; i < 35; i++) {
    const isPoll = faker.datatype.boolean({ probability: 0.2 }); 
    const authorId = faker.helpers.arrayElement(fakeUserIds);
    
    const [postRow] = await db.insert(schema.forumPosts).values({
      userId: authorId,
      title: isPoll ? faker.lorem.sentence({ min: 4, max: 8 }) + "?" : faker.lorem.sentence({ min: 4, max: 10 }),
      content: faker.lorem.paragraphs(2),
      type: isPoll ? "poll" : faker.helpers.arrayElement(["Post", "discussion"]),
      postType: "DEFAULT",
      createdAt: faker.date.recent({ days: 30 }),
    }).returning({ id: schema.forumPosts.id });
    
    const postId = postRow.id;
    postIds.push(postId);

    if (isPoll) {
      const [pollRow] = await db.insert(schema.forumPolls).values({
        postId,
        question: faker.lorem.sentence({ min: 4, max: 8 }) + "?",
      }).returning({ id: schema.forumPolls.id });
      const pollId = pollRow.id;
      
      const optionsCount = faker.number.int({ min: 2, max: 4 });
      const optionIds: number[] = [];
      for (let j = 0; j < optionsCount; j++) {
        const [optRow] = await db.insert(schema.forumPollOptions).values({
          pollId,
          optionText: faker.lorem.words({ min: 1, max: 3 }),
        }).returning({ id: schema.forumPollOptions.id });
        optionIds.push(optRow.id);
      }
      
      const voters = faker.helpers.arrayElements(fakeUserIds, { min: 2, max: 10 });
      for (const voterId of voters) {
        await db.insert(schema.forumPollVotes).values({
          pollId,
          optionId: faker.helpers.arrayElement(optionIds),
          userId: voterId,
        });
      }
    }
  }

  console.log("💬 Generating 60 Comments...");
  for (let i = 0; i < 60; i++) {
    await db.insert(schema.forumComments).values({
      postId: faker.helpers.arrayElement(postIds),
      userId: faker.helpers.arrayElement(fakeUserIds),
      content: faker.lorem.sentences({ min: 1, max: 3 }),
      createdAt: faker.date.recent({ days: 15 }),
    });
  }

  console.log("🚗 Generating 15 Transit Rides...");
  for (let i = 0; i < 15; i++) {
    const direction = faker.helpers.arrayElement(["aller", "retour"] as const);
    const isAller = direction === "aller";
    const seats = faker.helpers.arrayElement([2, 3, 4]);
    
    const [rideRow] = await db.insert(schema.transitPosts).values({
      userId: faker.helpers.arrayElement(fakeUserIds),
      direction,
      fromLocation: isAller ? faker.helpers.arrayElement(["Oujda Center", "Technopole", "Train Station"]) : "Campus Zone01",
      toLocation: isAller ? "Campus Zone01" : faker.helpers.arrayElement(["Oujda Center", "Technopole", "Train Station"]),
      departureTime: faker.date.soon({ days: 3 }),
      meetingPoint: isAller ? "Main Gate" : "Zone01 Parking",
      notes: faker.datatype.boolean() ? faker.lorem.sentence() : null,
      vehicleType: faker.helpers.arrayElement(["car", "moto"] as const),
      seats,
      status: "open",
    }).returning({ id: schema.transitPosts.id });
    
    const rideId = rideRow.id;
    
    const bookingsCount = faker.number.int({ min: 0, max: seats });
    const passengers = faker.helpers.arrayElements(fakeUserIds, bookingsCount);
    for (const passId of passengers) {
      await db.insert(schema.transitBookings).values({
        postId: rideId,
        userId: passId,
      });
    }
    
    if (bookingsCount >= seats) {
      await db.update(schema.transitPosts).set({ status: "full" }).where(eq(schema.transitPosts.id, rideId));
    }
  }

  console.log("⚽ Generating 8 Arena Matches...");
  for (let i = 0; i < 8; i++) {
    const maxPlayers = 12;
    const [matchRow] = await db.insert(schema.arenaMatches).values({
      userId: faker.helpers.arrayElement(fakeUserIds),
      matchType: faker.helpers.arrayElement(["football", "basketball"] as const),
      location: faker.helpers.arrayElement(["Oujda Sports Complex", "Campus Arena", "City Stadium"]),
      matchDay: faker.helpers.arrayElement(["FRIDAY", "SATURDAY"] as const),
      maxPlayers,
      notes: "Friendly match, bring your own gear!",
      status: "scheduled",
    }).returning({ id: schema.arenaMatches.id });
    
    const matchId = matchRow.id;
    
    const playersCount = faker.number.int({ min: 2, max: 10 });
    const players = faker.helpers.arrayElements(fakeUserIds, playersCount);
    let teamAPlayersCount = 0;
    let teamBPlayersCount = 0;
    for (const playerId of players) {
      const team = teamAPlayersCount < 6 && (teamBPlayersCount >= 6 || faker.datatype.boolean()) ? "A" : "B";
      if (team === "A") teamAPlayersCount++;
      else teamBPlayersCount++;

      await db.insert(schema.arenaMatchPlayers).values({
        matchId,
        userId: playerId,
        team,
      });
    }
  }

  console.log("🍔 Generating 12 Eats Sessions...");
  for (let i = 0; i < 12; i++) {
    const hostId = faker.helpers.arrayElement(fakeUserIds);
    const restaurantName = faker.helpers.arrayElement([
      "Café Central", "Pizza Hut", "McDonald's", "Tacos de Lyon", 
      "Oujda Crêpe", "Wok & Co", "Burger House", "Chinois Oujda"
    ]);
    const deliveryFee = faker.helpers.arrayElement([0, 5, 10, 15]);
    const status = faker.helpers.arrayElement(["OPEN", "LOCKED", "ARRIVED", "COMPLETED"] as const);
    
    const [sessionRow] = await db.insert(schema.eatsOrderSessions).values({
      hostId,
      restaurantName,
      menuUrl: faker.datatype.boolean() ? `https://${restaurantName.toLowerCase().replace(/[^a-z]/g, '')}-menu.com` : null,
      deliveryFee,
      status,
      closesAt: faker.date.soon({ days: 1 }),
    }).returning({ id: schema.eatsOrderSessions.id });

    const sessionId = sessionRow.id;

    const itemsCount = faker.number.int({ min: 2, max: 6 });
    const participants = faker.helpers.arrayElements(fakeUserIds, itemsCount);
    for (const pId of participants) {
      await db.insert(schema.eatsOrderItems).values({
        sessionId,
        userId: pId,
        itemName: faker.helpers.arrayElement([
          "Café Noir", "Tacos Mixte", "Pizza Margherita", 
          "Panini Poulet", "Jus d'Orange", "Msemen + Thé", "Cheese Burger"
        ]),
        price: faker.number.float({ min: 8, max: 65 }).toFixed(2),
        notes: faker.datatype.boolean() ? faker.helpers.arrayElement(["No onions", "Extra cheese", "Hot sauce", "Sugar on side"]) : null,
      });
    }
  }

  console.log("🏡 Generating 12 Habitat Listings & Profiles...");
  for (const uId of fakeUserIds) {
    await db.insert(schema.habitatProfiles).values({
      userId: uId,
      bio: faker.lorem.sentence(),
      maxBudget: faker.number.float({ min: 600, max: 2505 }).toFixed(2),
      isSmoker: faker.datatype.boolean(),
      sleepSchedule: faker.helpers.arrayElement(["EARLY_BIRD", "NIGHT_OWL", "FLEXIBLE"] as const),
      noiseLevel: faker.helpers.arrayElement(["QUIET", "MODERATE", "LOUD"] as const),
    });
  }

  for (let i = 0; i < 12; i++) {
    const hostId = faker.helpers.arrayElement(fakeUserIds);
    const title = faker.helpers.arrayElement([
      "Cozy Room near Zone 01", "Studio for rent city center",
      "Looking for Roommate (AC + Wifi)", "Shared apartment close to campus",
      "Room available in Technopole", "Quiet room for study"
    ]);
    const totalSpots = faker.helpers.arrayElement([2, 3, 4]);
    const availableSpots = faker.number.int({ min: 1, max: totalSpots });

    const [listingRow] = await db.insert(schema.habitatListings).values({
      hostId,
      title,
      description: faker.lorem.paragraph(),
      price: faker.number.float({ min: 500, max: 1800 }).toFixed(2),
      location: faker.helpers.arrayElement(["Oujda Center", "Technopole", "Campus Gate", "Train Station Area"]),
      amenities: JSON.stringify(faker.helpers.arrayElements(["Wifi", "AC", "Kitchen", "Washing Machine", "Balcony"], { min: 2, max: 4 })),
      rules: "Keep common areas clean, respect quiet hours",
      totalSpots,
      availableSpots,
      status: availableSpots === 0 ? "FILLED" : "AVAILABLE",
    }).returning({ id: schema.habitatListings.id });

    const listingId = listingRow.id;

    const bookingsCount = totalSpots - availableSpots;
    if (bookingsCount > 0) {
      const roommates = faker.helpers.arrayElements(fakeUserIds.filter(id => id !== hostId), bookingsCount);
      for (const rId of roommates) {
        await db.insert(schema.habitatBookings).values({
          listingId,
          userId: rId,
        });
      }
    }

    const [postRow] = await db.insert(schema.habitatPosts).values({
      userId: hostId,
      title,
      description: faker.lorem.paragraph(),
      address: faker.location.streetAddress(),
      rentPerPerson: faker.number.int({ min: 500, max: 1500 }),
      spotsAvailable: availableSpots,
      tags: JSON.stringify(faker.helpers.arrayElements(["AC", "Wifi", "Kitchen", "Near Campus"])),
      rules: "No smoking, quiet hours",
      status: availableSpots === 0 ? "filled" : "open",
    }).returning({ id: schema.habitatPosts.id });

    const postId = postRow.id;
    if (bookingsCount > 0) {
      const roommates = faker.helpers.arrayElements(fakeUserIds.filter(id => id !== hostId), bookingsCount);
      for (const rId of roommates) {
        await db.insert(schema.habitatRequests).values({
          postId,
          userId: rId,
          message: "Hey, I'd love to join this space!",
          status: "accepted",
        });
      }
    }
  }

  console.log("✨ Database Seeding Completed Successfully! The application is now alive! ✨");
  process.exit(0);
}

seed().catch((err) => {
  console.error("❌ Seeding failed:", err);
  process.exit(1);
});
