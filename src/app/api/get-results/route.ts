import { NextRequest, NextResponse } from 'next/server';
import { DATABASE_PATH } from '@/lib/database/config'; // Добавьте этот импорт
import Database from 'better-sqlite3';
import fs from 'fs';

export async function GET(request: NextRequest) {
  try {
    // ИСПОЛЬЗУЕМ ЕДИНУЮ БАЗУ ДАННЫХ
    const dbPath = DATABASE_PATH;
    const dbDir = process.cwd() + '/lib/database';
    
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }

    const db = new Database(dbPath);
    
    // Ваша логика работы с результатами...
    
    db.close();
    return NextResponse.json({ results: [] });
    
  } catch (error) {
    console.error('Error getting results:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}