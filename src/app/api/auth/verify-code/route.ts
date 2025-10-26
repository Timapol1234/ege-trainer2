import { NextRequest, NextResponse } from 'next/server';
import { 
  verifyCode, 
  createUser, 
  validateEmail,
  checkUserExists,
  getRemainingAttempts,
  checkVerifyCodeRateLimit,
  checkVerificationCodeExists,
  canCreateUser // Добавляем новую функцию
} from '@/lib/services/authService';

export async function POST(request: NextRequest) {
  try {
    const { email, code } = await request.json();
    
    // Проверка обязательных полей
    if (!email || !code) {
      return NextResponse.json(
        { error: 'Email и код обязательны' },
        { status: 400 }
      );
    }

    // Валидация email
    if (!validateEmail(email)) {
      return NextResponse.json(
        { error: 'Неверный формат email адреса' },
        { status: 400 }
      );
    }

    // Проверка длины кода
    if (code.length !== 6 || !/^\d+$/.test(code)) {
      return NextResponse.json(
        { error: 'Код должен состоять из 6 цифр' },
        { status: 400 }
      );
    }

    // ПРОВЕРКА: Был ли вообще отправлен код на этот email
    const codeExists = await checkVerificationCodeExists(email);
    if (!codeExists) {
      console.log(`❌ Код не был отправлен для: ${email}`);
      return NextResponse.json(
        { error: 'Код подтверждения не был отправлен на этот email. Запросите код сначала.' },
        { status: 400 }
      );
    }

    // Проверка rate limit для verify-code
    const rateLimit = await checkVerifyCodeRateLimit(email);
    
    if (!rateLimit.allowed) {
      const waitMinutes = rateLimit.retryAfter 
        ? Math.max(1, Math.ceil(rateLimit.retryAfter / 60))
        : 2;
      
      return NextResponse.json(
        { 
          error: `Слишком много запросов. Попробуйте через ${waitMinutes} ${waitMinutes === 1 ? 'минуту' : 'минут'}.`,
          retryAfter: rateLimit.retryAfter
        },
        { status: 429 }
      );
    }

    // Проверяем количество оставшихся попыток ввода кода
    const attemptsCheck = await getRemainingAttempts(email);
    if (attemptsCheck.remaining <= 0) {
      const retryAfter = attemptsCheck.retryAfter || 60;
      const waitMinutes = Math.ceil(retryAfter / 60);
      
      return NextResponse.json(
        { 
          error: `Превышено количество попыток ввода кода. Попробуйте через ${waitMinutes} ${waitMinutes === 1 ? 'минуту' : 'минут'}.`,
          retryAfter
        },
        { status: 429 }
      );
    }

    console.log(`🔐 Проверка кода для: ${email}, код: ${code}, осталось попыток: ${attemptsCheck.remaining}`);
    
    // Проверяем код
    const verificationResult = await verifyCode(email, code);
    
    if (!verificationResult.valid) {
      console.log(`❌ Неверный код для: ${email}, осталось попыток: ${verificationResult.remainingAttempts}`);
      
      return NextResponse.json(
        { 
          error: 'Неверный или просроченный код подтверждения',
          remainingAttempts: verificationResult.remainingAttempts
        },
        { status: 400 }
      );
    }
    
    console.log(`✅ Код верный для: ${email}, проверяем возможность создания пользователя...`);
    
    // Проверяем, можно ли создать пользователя
    const creationCheck = await canCreateUser(email);
    if (!creationCheck.canCreate) {
      console.log(`❌ Невозможно создать пользователя для: ${email}, причина: ${creationCheck.reason}`);
      return NextResponse.json(
        { error: creationCheck.reason || 'Невозможно создать аккаунт' },
        { status: 409 }
      );
    }

    // Создаем пользователя
    const createResult = await createUser(email);
    
    if (!createResult.success) {
      console.log(`❌ Ошибка создания пользователя для: ${email}, ошибка: ${createResult.error}`);
      return NextResponse.json(
        { error: createResult.error || 'Ошибка создания аккаунта' },
        { status: 500 }
      );
    }
    
    console.log(`✅ Пользователь создан с ID: ${createResult.userId}`);
    
    return NextResponse.json({ 
      success: true,
      userId: createResult.userId,
      message: 'Аккаунт создан успешно'
    });
    
  } catch (error) {
    console.error('❌ Verify code error:', error);
    
    const errorMessage = error instanceof Error 
      ? (process.env.NODE_ENV === 'development' ? error.message : 'Внутренняя ошибка сервера')
      : 'Внутренняя ошибка сервера при подтверждении кода';
    
    return NextResponse.json(
      { error: errorMessage },
      { status: 500 }
    );
  }
}