import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { normalizeDocument, searchCustomers } from "@/lib/duplicata";
import { errorResponse } from "@/lib/route-error";

// GET ?q=<CPF/CNPJ or name> → matching Bling contacts
export async function GET(req: NextRequest) {
  const userId = await getSession(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (!normalizeDocument(q) && q.length < 3) {
    return NextResponse.json(
      { error: "Digite um CPF/CNPJ completo ou pelo menos 3 letras do nome" },
      { status: 400 }
    );
  }

  try {
    return NextResponse.json({ customers: await searchCustomers(userId, q) });
  } catch (err) {
    return errorResponse(err);
  }
}
