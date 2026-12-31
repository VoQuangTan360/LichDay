const admin = require('firebase-admin');

const serviceAccount = JSON.parse(
  process.env.FIREBASE_SERVICE_ACCOUNT
);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});

const db = admin.firestore();

const RETENTION_COUNT = 8;
const SOURCE = 'schedules';
const DESTINATION = 'scheduleBackups';

let copiedDocuments = 0;

async function copyCollection(source, destination) {
  const snapshot = await source.get();

  for (const doc of snapshot.docs) {
    const target = destination.doc(doc.id);

    await target.set(doc.data());
    copiedDocuments++;

    const subcollections =
      await doc.ref.listCollections();

    for (const sub of subcollections) {
      await copyCollection(
        sub,
        target.collection(sub.id)
      );
    }
  }
}

async function backup() {
  const backupId = new Date()
    .toISOString()
    .replace(/[:.]/g, '-');

  const backupRef = db
    .collection(DESTINATION)
    .doc(backupId);

  await backupRef.set({
    backupType: 'weekly-schedules-v1',
    createdAt: admin.firestore.Timestamp.now(),
    source: SOURCE,
    status: 'running'
  });

  try {
    await copyCollection(
      db.collection(SOURCE),
      backupRef.collection(SOURCE)
    );

    await backupRef.update({
      status: 'completed',
      documentCount: copiedDocuments,
      completedAt: admin.firestore.Timestamp.now()
    });

  } catch (error) {
    await backupRef.update({
      status: 'failed'
    });

    throw error;
  }

  console.log(
    `Backup completed: ${copiedDocuments} documents`
  );

  const snapshot = await db
    .collection(DESTINATION)
    .where('backupType', '==', 'weekly-schedules-v1')
    .get();

  const completed = snapshot.docs
    .filter(doc => doc.data().status === 'completed')
    .sort((a, b) =>
      b.data().createdAt.toMillis() -
      a.data().createdAt.toMillis()
    );

  const oldBackups = completed.slice(RETENTION_COUNT);

  for (const doc of oldBackups) {
    await db.recursiveDelete(doc.ref);
    console.log(`Deleted old backup: ${doc.id}`);
  }
}

backup().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
