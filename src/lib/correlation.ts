import { db } from '../db/index.ts';
import { incidentClusters, issues } from '../db/schema.ts';
import { and, desc, eq, isNull, ne } from 'drizzle-orm';

export interface CorrelationCandidate {
  resourceName: string;
  resourceVersion: string;
  framework: string;
  fivemArtifact: string;
  category: string;
  errorSignature: string;
  title: string;
  isPublic?: boolean;
  serverId?: number | null;
}

export function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3)
  );
}

export function jaccardSimilarity(a: string, b: string): number {
  const sa = tokenize(a);
  const sb = tokenize(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let intersection = 0;
  for (const token of sa) {
    if (sb.has(token)) intersection++;
  }
  const union = sa.size + sb.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export async function correlateIssueWithNetwork(
  newIssueId: number,
  candidate: CorrelationCandidate
): Promise<{
  clusterId: number | null;
  confidenceScore: number;
  signalsUsed: string[];
}> {
  const isPublic = candidate.isPublic === true;
  const scopedServerId = isPublic ? null : (candidate.serverId ?? null);

  // Never correlate private non-server reports into shared clusters
  if (!isPublic && !scopedServerId) {
    return { clusterId: null, confidenceScore: 0, signalsUsed: [] };
  }

  const clusterConditions = [eq(incidentClusters.isPublic, isPublic)];
  if (!isPublic && scopedServerId) {
    clusterConditions.push(eq(incidentClusters.serverId, scopedServerId));
  } else {
    clusterConditions.push(isNull(incidentClusters.serverId));
  }

  const existingClusters = await db
    .select()
    .from(incidentClusters)
    .where(and(...clusterConditions))
    .orderBy(desc(incidentClusters.updatedAt))
    .limit(100);

  let bestCluster: typeof incidentClusters.$inferSelect | null = null;
  let bestScore = 0;
  let bestSignals: string[] = [];

  for (const cluster of existingClusters) {
    let score = 0;
    const signals: string[] = [];

    if (
      candidate.resourceName &&
      cluster.resourceName.toLowerCase() === candidate.resourceName.toLowerCase()
    ) {
      score += 35;
      signals.push(`Resource match (${cluster.resourceName})`);
    }
    if (
      candidate.resourceVersion &&
      cluster.affectedVersions.includes(candidate.resourceVersion)
    ) {
      score += 15;
      signals.push(`Version overlap (${candidate.resourceVersion})`);
    }
    if (
      candidate.framework &&
      cluster.framework.toLowerCase() === candidate.framework.toLowerCase()
    ) {
      score += 15;
      signals.push(`Framework match (${cluster.framework})`);
    }
    if (candidate.errorSignature && cluster.errorSignature) {
      const sim = jaccardSimilarity(candidate.errorSignature, cluster.errorSignature);
      if (sim >= 0.3) {
        const pts = Math.round(sim * 35);
        score += pts;
        signals.push(`Error signature similarity (${Math.round(sim * 100)}%)`);
      }
    } else {
      const titleSim = jaccardSimilarity(candidate.title, cluster.title);
      if (titleSim >= 0.25) {
        score += Math.round(titleSim * 25);
        signals.push(`Symptom overlap (${Math.round(titleSim * 100)}%)`);
      }
    }

    if (score > bestScore && score >= 50) {
      bestScore = Math.min(98, score);
      bestCluster = cluster;
      bestSignals = signals;
    }
  }

  if (bestCluster) {
    const mergedVersions = Array.from(
      new Set([...bestCluster.affectedVersions, candidate.resourceVersion].filter(Boolean))
    );
    const mergedSignals = Array.from(new Set([...bestCluster.signalsUsed, ...bestSignals]));

    await db
      .update(incidentClusters)
      .set({
        affectedVersions: mergedVersions,
        signalsUsed: mergedSignals,
        confidenceScore: Math.max(bestCluster.confidenceScore, bestScore),
        reportCount: bestCluster.reportCount + 1,
        updatedAt: new Date(),
      })
      .where(eq(incidentClusters.id, bestCluster.id));

    await db
      .update(issues)
      .set({ clusterId: bestCluster.id, updatedAt: new Date() })
      .where(eq(issues.id, newIssueId));

    return {
      clusterId: bestCluster.id,
      confidenceScore: Math.max(bestCluster.confidenceScore, bestScore),
      signalsUsed: mergedSignals,
    };
  }

  // Check unclustered/recent peers within the exact same privacy scope
  if (candidate.resourceName) {
    const peerConditions = [
      ne(issues.id, newIssueId),
      eq(issues.isPublic, isPublic),
      eq(issues.category, candidate.category),
    ];
    if (!isPublic && scopedServerId) {
      peerConditions.push(eq(issues.serverId, scopedServerId));
    }

    const peers = await db
      .select()
      .from(issues)
      .where(and(...peerConditions))
      .orderBy(desc(issues.createdAt))
      .limit(100);

    for (const peer of peers) {
      if (
        peer.resourceName &&
        peer.resourceName.toLowerCase() === candidate.resourceName.toLowerCase()
      ) {
        const signals = [
          `Resource match (${candidate.resourceName})`,
          `Category match (${candidate.category})`,
        ];
        let confidence = 55;
        if (peer.framework === candidate.framework) {
          confidence += 15;
          signals.push(`Framework match (${candidate.framework})`);
        }
        if (peer.resourceVersion === candidate.resourceVersion && candidate.resourceVersion) {
          confidence += 15;
          signals.push(`Version match (${candidate.resourceVersion})`);
        }

        const created = await db
          .insert(incidentClusters)
          .values({
            title: `${candidate.resourceName}: ${candidate.category} correlation`,
            resourceName: candidate.resourceName,
            affectedVersions: [candidate.resourceVersion, peer.resourceVersion || ''].filter(Boolean),
            framework: candidate.framework || 'QBCore',
            errorSignature: candidate.errorSignature || peer.errorSignature || '',
            signalsUsed: signals,
            confidenceScore: Math.min(95, confidence),
            reportCount: 2,
            fixStatus: 'investigating',
            isPublic,
            serverId: scopedServerId,
          })
          .returning();

        const clusterId = created[0].id;
        await db.update(issues).set({ clusterId }).where(eq(issues.id, newIssueId));
        if (!peer.clusterId) {
          await db.update(issues).set({ clusterId }).where(eq(issues.id, peer.id));
        }

        return { clusterId, confidenceScore: created[0].confidenceScore, signalsUsed: signals };
      }
    }
  }

  return { clusterId: null, confidenceScore: 0, signalsUsed: [] };
}

