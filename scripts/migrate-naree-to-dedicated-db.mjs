import "dotenv/config";
import { Prisma, PrismaClient } from "@prisma/client";

const DRY_RUN = process.argv.includes("--dry-run");

function getTopologicalModels() {
  const models = Prisma.dmmf.datamodel.models;
  const byName = new Map(models.map((m) => [m.name, m]));
  const deps = new Map();
  const adj = new Map();

  for (const m of models) {
    deps.set(m.name, new Set());
    adj.set(m.name, []);
  }

  for (const m of models) {
    for (const f of m.fields) {
      if (f.relationFromFields && f.relationFromFields.length > 0 && f.type !== m.name && byName.has(f.type)) {
        deps.get(m.name).add(f.type);
      }
    }
  }

  const inDegree = new Map();
  for (const m of models) {
    const parentDeps = deps.get(m.name);
    inDegree.set(m.name, parentDeps.size);
    for (const parent of parentDeps) {
      adj.get(parent).push(m.name);
    }
  }

  const queue = [];
  for (const m of models) {
    if ((inDegree.get(m.name) || 0) === 0) queue.push(m.name);
  }

  const ordered = [];
  while (queue.length > 0) {
    const curr = queue.shift();
    ordered.push(byName.get(curr));
    for (const child of adj.get(curr) || []) {
      const next = (inDegree.get(child) || 0) - 1;
      inDegree.set(child, next);
      if (next === 0) queue.push(child);
    }
  }

  for (const m of models) {
    if (!ordered.some((o) => o.name === m.name)) ordered.push(m);
  }

  return ordered;
}

function delegateOf(client, modelName) {
  const key = modelName[0].toLowerCase() + modelName.slice(1);
  return client[key];
}

function getFkDescriptors(model) {
  const fks = [];
  for (const f of model.fields) {
    if (f.kind === "object" && f.relationFromFields && f.relationFromFields.length > 0) {
      const fromField = f.relationFromFields[0];
      const scalarField = model.fields.find((sf) => sf.name === fromField);
      fks.push({
        fkField: fromField,
        targetModel: f.type,
        isRequired: Boolean(scalarField?.isRequired),
        isSelf: f.type === model.name,
      });
    }
  }
  return fks;
}

async function main() {
  const sourceUrl = process.env.DATABASE_URL;
  const targetUrl = process.env.NAREE_DATABASE_URL;

  if (!sourceUrl) throw new Error("DATABASE_URL is not set");
  if (!targetUrl) throw new Error("NAREE_DATABASE_URL is not set");
  if (sourceUrl === targetUrl) throw new Error("DATABASE_URL and NAREE_DATABASE_URL point to the same database");

  console.log("================================================================================");
  console.log(`NAREE FOUNDATION DEDICATED DATABASE MIGRATION ${DRY_RUN ? "(DRY RUN)" : "(LIVE COPY)"}`);
  console.log("================================================================================\n");

  const src = new PrismaClient({ datasources: { db: { url: sourceUrl } } });
  const dst = new PrismaClient({ datasources: { db: { url: targetUrl } } });

  try {
    const nareeOrg = await src.organization.findFirst({
      where: {
        OR: [
          { code: "NAREE" },
          { name: { contains: "Naree Foundation" }, code: { not: "NFVS" } },
        ],
      },
    });

    if (!nareeOrg) {
      throw new Error("Could not find Naree Foundation (NAREE) organization in source database!");
    }

    console.log(`Found Naree Foundation Org: ${nareeOrg.name} (${nareeOrg.code}) [id=${nareeOrg.id}]`);

    // Identify all users tied to Naree Foundation (+ SUPER_ADMIN for FK integrity)
    const [nareeEmployees, nareeMemberships, superAdmins] = await Promise.all([
      src.employee.findMany({
        where: { organizationId: nareeOrg.id },
        select: { userId: true },
      }),
      src.userCompanyMembership.findMany({
        where: { organizationId: nareeOrg.id },
        select: { userId: true },
      }),
      src.user.findMany({
        where: { role: { code: "SUPER_ADMIN" } },
        select: { id: true },
      }),
    ]);

    const nareeUserIds = new Set();
    for (const e of nareeEmployees) if (e.userId) nareeUserIds.add(e.userId);
    for (const m of nareeMemberships) if (m.userId) nareeUserIds.add(m.userId);
    for (const s of superAdmins) nareeUserIds.add(s.id);

    console.log(`Identified ${nareeUserIds.size} User accounts associated with Naree Foundation / Super Admin.\n`);

    const orderedModels = getTopologicalModels();
    const copiedIdsByModel = new Map();
    let totalCopied = 0;
    let totalModelsWithRows = 0;

    for (const model of orderedModels) {
      const srcDel = delegateOf(src, model.name);
      const dstDel = delegateOf(dst, model.name);
      if (!srcDel || !dstDel) continue;

      const pkField = model.fields.find((f) => f.isId)?.name || "id";
      const hasOrgId = model.fields.some((f) => f.name === "organizationId");
      const fks = getFkDescriptors(model);
      const selfFkFields = fks.filter((f) => f.isSelf).map((f) => f.fkField);

      let rows = [];

      if (model.name === "Permission") {
        rows = await srcDel.findMany();
      } else if (model.name === "Role") {
        rows = await srcDel.findMany({
          where: {
            OR: [{ organizationId: null }, { organizationId: nareeOrg.id }],
          },
        });
      } else if (model.name === "RolePermission") {
        const roleIds = Array.from(copiedIdsByModel.get("Role") || []);
        if (roleIds.length > 0) {
          rows = await srcDel.findMany({ where: { roleId: { in: roleIds } } });
        }
      } else if (model.name === "Organization") {
        rows = await srcDel.findMany({ where: { id: nareeOrg.id } });
      } else if (model.name === "User") {
        const ids = Array.from(nareeUserIds);
        if (ids.length > 0) {
          rows = await srcDel.findMany({ where: { id: { in: ids } } });
        }
      } else if (model.name === "Session") {
        // Sessions stay fresh on login or only copy sessions active on nareeOrg
        rows = await srcDel.findMany({
          where: {
            activeCompanyId: nareeOrg.id,
            userId: { in: Array.from(nareeUserIds) },
          },
        });
      } else if (hasOrgId) {
        rows = await srcDel.findMany({ where: { organizationId: nareeOrg.id } });
      } else {
        // Child/junction table without organizationId: resolve via parent FKs
        const parentFks = fks.filter((fk) => !fk.isSelf && copiedIdsByModel.has(fk.targetModel));
        // Prefer non-User parent FKs first (e.g., invoiceId, taskId, employeeId) so Super Admin doesn't drag NFVS records
        const nonUserParentFks = parentFks.filter((fk) => fk.targetModel !== "User");
        const chosenFks = nonUserParentFks.length > 0 ? nonUserParentFks : parentFks;

        if (chosenFks.length > 0) {
          const orClauses = [];
          for (const fk of chosenFks) {
            const parentIds = Array.from(copiedIdsByModel.get(fk.targetModel) || []);
            if (parentIds.length > 0) {
              orClauses.push({ [fk.fkField]: { in: parentIds } });
            }
          }
          if (orClauses.length > 0) {
            rows = await srcDel.findMany({
              where: orClauses.length === 1 ? orClauses[0] : { OR: orClauses },
            });
          }
        }
      }

      // Sanitize FKs that point to uncopied NFVS records (e.g. actorId/managerId/senderId)
      const validRows = [];
      for (const r of rows) {
        const clean = { ...r };
        let dropRow = false;

        for (const fk of fks) {
          if (fk.isSelf) continue;
          const val = clean[fk.fkField];
          if (val === null || val === undefined) continue;
          const allowedSet = copiedIdsByModel.get(fk.targetModel);
          if (allowedSet && !allowedSet.has(String(val))) {
            if (fk.isRequired) {
              dropRow = true;
              break;
            } else {
              clean[fk.fkField] = null;
            }
          }
        }

        if (!dropRow) validRows.push(clean);
      }

      const copiedSet = new Set(copiedIdsByModel.get(model.name) || []);
      for (const vr of validRows) {
        if (vr[pkField] !== undefined && vr[pkField] !== null) {
          copiedSet.add(String(vr[pkField]));
        }
      }
      copiedIdsByModel.set(model.name, copiedSet);

      if (validRows.length === 0) continue;
      totalModelsWithRows++;
      totalCopied += validRows.length;

      if (DRY_RUN) {
        console.log(`  [DRY RUN] ${model.name}: ${validRows.length} row(s) ready`);
        continue;
      }

      // Pass 1: insert without self-FKs
      const selfFkFollowups = [];
      const insertBatch = validRows.map((vr) => {
        const copy = { ...vr };
        if (selfFkFields.length > 0) {
          const patch = {};
          let hasPatch = false;
          for (const sf of selfFkFields) {
            if (copy[sf] !== null && copy[sf] !== undefined) {
              patch[sf] = copy[sf];
              hasPatch = true;
              copy[sf] = null;
            }
          }
          if (hasPatch) selfFkFollowups.push({ pk: copy[pkField], patch });
        }
        return copy;
      });

      const BATCH_SIZE = 200;
      let inserted = 0;
      for (let i = 0; i < insertBatch.length; i += BATCH_SIZE) {
        const chunk = insertBatch.slice(i, i + BATCH_SIZE);
        const res = await dstDel.createMany({ data: chunk, skipDuplicates: true });
        inserted += res.count || 0;
      }

      // Pass 2: restore self-FKs
      for (const fup of selfFkFollowups) {
        await dstDel.update({
          where: { [pkField]: fup.pk },
          data: fup.patch,
        }).catch(() => {});
      }

      console.log(`  ✓ ${model.name}: ${validRows.length} source -> ${inserted} inserted`);
    }

    console.log("\n================================================================================");
    console.log(`SUMMARY: ${totalCopied} row(s) across ${totalModelsWithRows} model(s) ${DRY_RUN ? "would be migrated" : "migrated to u100658700_nfcrm"}.`);
    console.log("Source database (u100658700_Ncfvscrm) was NOT modified.");
    console.log("================================================================================\n");
  } finally {
    await src.$disconnect();
    await dst.$disconnect();
  }
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
