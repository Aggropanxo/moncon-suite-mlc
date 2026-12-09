import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getDatabase, ref, onValue, set, update, remove, get, push, query, limitToLast, onDisconnect } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { getStorage, ref as storageRef, uploadBytesResumable, getDownloadURL } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-storage.js";

const firebaseConfig = {
  apiKey: "AIzaSyBd5MEZdMmgzBs1xCyeGYeKtQx5gJIeY3w",
  authDomain: "dashboard-vulnerabilidades-mlc.firebaseapp.com",
  databaseURL: "https://dashboard-vulnerabilidades-mlc-default-rtdb.firebaseio.com",
  projectId: "dashboard-vulnerabilidades-mlc",
  storageBucket: "dashboard-vulnerabilidades-mlc.firebasestorage.app",
  messagingSenderId: "1043912631590",
  appId: "1:1043912631590:web:14638fc1503882f1268de7",
  measurementId: "G-MBLS9ZNJJL"
};

const app = initializeApp(firebaseConfig);
export const db = getDatabase(app);
export const auth = getAuth(app);
export const storage = getStorage(app);
export { ref, onValue, set, update, remove, get, push, query, limitToLast, onDisconnect, storageRef, uploadBytesResumable, getDownloadURL };
