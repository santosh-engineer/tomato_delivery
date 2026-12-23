import type { Logger } from "pino";
import type { DbPool } from "../../platform/db/pool.js";
import { withTransaction } from "../../platform/db/pool.js";
import { hashPassword } from "../../platform/auth/password.js";
import type { RedisClient } from "../../platform/redis/redis.js";
import { REDIS_KEYS } from "../../platform/redis/redis.js";

const DEFAULT_DEMO_PASSWORD = process.env.DEMO_PASSWORD || "tomato-demo-123";

const DEMO_RESTAURANTS = [
  {
    email: "demo-spice@tomato.local",
    name: "Deccan Spice Kitchen",
    cuisine: "Hyderabadi & Biryani",
    prepMinutes: 14,
    lat: 17.3915,
    lng: 78.4812,
    menu: [
      {
        name: "Dum Chicken Biryani",
        description: "Slow-cooked saffron basmati rice with tender chicken",
        pricePaise: 32000,
      },
      {
        name: "Paneer 65 Roll",
        description: "Crisp spiced paneer wrapped in roomali roti",
        pricePaise: 19000,
      },
      {
        name: "Mirchi Ka Salan",
        description: "Traditional roasted peanut and sesame gravy",
        pricePaise: 14000,
      },
      {
        name: "Double Ka Meetha",
        description: "Warm saffron bread pudding with pistachios",
        pricePaise: 12000,
      },
    ],
  },
  {
    email: "demo-hearth@tomato.local",
    name: "Woodfire Hearth Pizza",
    cuisine: "Sourdough Pizza & Pasta",
    prepMinutes: 16,
    lat: 17.3812,
    lng: 78.4935,
    menu: [
      {
        name: "Tomato Margherita",
        description: "San Marzano tomato sauce, fresh basil, buffalo mozzarella",
        pricePaise: 34000,
      },
      {
        name: "Smoky Pepperoni",
        description: "Crisp wood-fired crust with spicy pepperoni and oregano",
        pricePaise: 42000,
      },
      {
        name: "Truffle Mushroom Pasta",
        description: "Creamy fettuccine with roasted wild mushrooms",
        pricePaise: 36000,
      },
      {
        name: "Garlic Herb Knots",
        description: "Six baked sourdough knots with chili oil dip",
        pricePaise: 16000,
      },
    ],
  },
  {
    email: "demo-bowl@tomato.local",
    name: "Green Bowl Express",
    cuisine: "Fresh Bowls & Smoothies",
    prepMinutes: 10,
    lat: 17.3878,
    lng: 78.4744,
    menu: [
      {
        name: "Charred Tofu Harvest Bowl",
        description: "Quinoa, roasted sweet potato, edamame, sesame dressing",
        pricePaise: 28000,
      },
      {
        name: "Peri-Peri Chicken Bowl",
        description: "Herb brown rice, grilled chicken, corn salsa",
        pricePaise: 31000,
      },
      {
        name: "Mango Chia Smoothie",
        description: "Alphonso mango, coconut milk, toasted chia",
        pricePaise: 17000,
      },
      {
        name: "Crispy Falafel Wrap",
        description: "Tahini sauce, pickled turnip, crisp lettuce",
        pricePaise: 21000,
      },
    ],
  },
] as const;

export async function seedDemoData(
  pool: DbPool,
  redis: RedisClient,
  logger: Logger,
  demoPassword: string = DEFAULT_DEMO_PASSWORD
): Promise<void> {
  const demoHash = await hashPassword(demoPassword);

  await withTransaction(pool, async (client) => {
    await client.query(
      `INSERT INTO users (role, email, password_hash, name, lat, lng, is_demo)
       VALUES ('customer', 'demo-customer@tomato.local', $1, 'Asha Verma (Demo)', 17.3942, 78.4968, true)
       ON CONFLICT (email) DO NOTHING`,
      [demoHash]
    );

    const riderRes = await client.query<{ id: string }>(
      `INSERT INTO users (role, email, password_hash, name, lat, lng, is_demo)
       VALUES ('rider', 'demo-rider@tomato.local', $1, 'Ravi Kumar (Demo)', 17.3885, 78.4842, true)
       ON CONFLICT (email) DO UPDATE SET is_demo = true
       RETURNING id`,
      [demoHash]
    );
    const riderId = riderRes.rows[0]?.id;
    if (riderId) {
      await client.query(
        `INSERT INTO riders (user_id, capacity, is_online)
         VALUES ($1, 2, true)
         ON CONFLICT (user_id) DO NOTHING`,
        [riderId]
      );
      const nowSec = Math.floor(Date.now() / 1000);
      const pipe = redis.pipeline();
      pipe.geoadd(REDIS_KEYS.ridersGeo, 78.4842, 17.3885, riderId);
      pipe.zadd(REDIS_KEYS.ridersSeen, nowSec, riderId);
      pipe.hset(`${REDIS_KEYS.riderMetaPrefix}${riderId}`, {
        lat: "17.3885",
        lng: "78.4842",
        seen_at: String(nowSec),
        online: "1",
      });
      await pipe.exec();
    }

    for (const rest of DEMO_RESTAURANTS) {
      const restRes = await client.query<{ id: string }>(
        `INSERT INTO users (role, email, password_hash, name, cuisine, prep_minutes, lat, lng, is_demo)
         VALUES ('restaurant', $1, $2, $3, $4, $5, $6, $7, true)
         ON CONFLICT (email) DO UPDATE SET is_demo = true
         RETURNING id`,
        [rest.email, demoHash, rest.name, rest.cuisine, rest.prepMinutes, rest.lat, rest.lng]
      );
      const restaurantId = restRes.rows[0]?.id;
      if (!restaurantId) continue;

      const existingMenu = await client.query<{ cnt: string }>(
        "SELECT COUNT(*)::text AS cnt FROM menu_items WHERE restaurant_id = $1",
        [restaurantId]
      );
      if (Number(existingMenu.rows[0]?.cnt ?? 0) === 0) {
        for (const item of rest.menu) {
          await client.query(
            `INSERT INTO menu_items (restaurant_id, name, description, price_paise, available)
             VALUES ($1, $2, $3, $4, true)`,
            [restaurantId, item.name, item.description, item.pricePaise]
          );
        }
      }
    }
  });

  logger.info("Demo restaurants, menus, customer, and rider ensured");
}
