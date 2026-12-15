from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from typing import Literal
from uuid import uuid4

from app.database import get_db
from app.dependencies import get_current_user, require_roles
from app.models import (
    Clinic, MedicineOrder, MedicineOrderItem, MedicineOrderPayment,
    MedicineProduct, Role, User,
)

router = APIRouter(prefix="/orders", tags=["Patient orders"])

# Starter catalog and example INR prices. A clinic should replace these with
# its approved products and current prices before using this for real orders.
PRODUCTS = [
    {"id": "paracetamol-500", "name": "Paracetamol 500 mg · 10 tablets", "category": "OTC medicine", "price": 25.0},
    {"id": "ors-sachets", "name": "Oral rehydration salts · 1 sachet", "category": "OTC medicine", "price": 20.0},
    {"id": "cetirizine-10", "name": "Cetirizine 10 mg · 10 tablets", "category": "OTC medicine", "price": 35.0},
    {"id": "thermometer", "name": "Digital thermometer", "category": "Medical device", "price": 160.0},
    {"id": "surgical-masks", "name": "Surgical masks · pack of 10", "category": "Medical supplies", "price": 45.0},
    {"id": "elastic-bandage", "name": "Elastic bandage", "category": "Medical supplies", "price": 60.0},
    {"id": "antiseptic-liquid", "name": "Antiseptic liquid · 100 ml", "category": "First aid", "price": 75.0},
]
PRODUCT_BY_ID = {product["id"]: product for product in PRODUCTS}
DELIVERY_CHARGE = 70.0


class OrderLineIn(BaseModel):
    product_id: str
    quantity: int = Field(ge=1, le=99)


class OrderCreateIn(BaseModel):
    items: list[OrderLineIn] = Field(min_length=1)
    delivery_address: str = Field(min_length=10, max_length=1000)
    payment_method: Literal["UPI", "CASH_ON_DELIVERY"] = "CASH_ON_DELIVERY"


class OrderStatusUpdateIn(BaseModel):
    status: str


class OrderPaymentIn(BaseModel):
    amount: float = Field(gt=0)
    method: Literal["CASH", "UPI", "CARD", "OTHER"]


class PaymentSettingsIn(BaseModel):
    upi_id: str = Field(min_length=3, max_length=128)


class ProductCreateIn(BaseModel):
    name: str = Field(min_length=2, max_length=180)
    category: str = Field(default="Medicine", min_length=2, max_length=80)
    description: str = Field(default="", max_length=500)
    price: float = Field(ge=0.01)


class DeliveryAssignmentIn(BaseModel):
    delivery_person_id: int | None


def require_patient(user):
    if user.role != Role.PATIENT:
        raise HTTPException(status_code=403, detail="Patient account required")
    return user


def serialize_order(order, items, payments=()):
    subtotal = round(sum(item.line_total for item in items), 2)
    paid_amount = round(sum(payment.amount for payment in payments), 2)
    return {
        "id": order.id,
        "status": order.status,
        "delivery_address": order.delivery_address,
        "total_amount": order.total_amount,
        "payment_method": order.payment_method,
        "payment_status": order.payment_status,
        "subtotal": subtotal,
        "delivery_charge": round(max(0, order.total_amount - subtotal), 2),
        "paid_amount": paid_amount,
        "amount_due": round(max(0, order.total_amount - paid_amount), 2),
        "payments": [{"amount": payment.amount, "method": payment.method,
                      "created_at": payment.created_at.isoformat()} for payment in payments],
        "created_at": order.created_at.isoformat(),
        "items": [{
            "product_id": item.product_id,
            "name": item.product_name,
            "unit_price": item.unit_price,
            "quantity": item.quantity,
            "line_total": item.line_total,
        } for item in items],
    }


def serialize_product(product):
    return {"id": product.product_key, "name": product.name,
            "category": product.category, "description": product.description,
            "price": product.unit_price, "active": product.is_active}


def clinic_products(db, clinic_id, active_only=True):
    query = db.query(MedicineProduct).filter_by(clinic_id=clinic_id)
    if active_only:
        query = query.filter(MedicineProduct.is_active.is_(True))
    return query.order_by(MedicineProduct.name).all()


@router.get("/catalog")
def catalog(db: Session = Depends(get_db), actor=Depends(get_current_user)):
    require_patient(actor)
    # Starter items remain available alongside this clinic's admin-managed catalog.
    return PRODUCTS + [serialize_product(product) for product in clinic_products(db, actor.clinic_id)]


@router.get("/delivery-quote")
def delivery_quote(actor=Depends(get_current_user)):
    require_patient(actor)
    return {"available": True, "delivery_charge": DELIVERY_CHARGE}


def serialize_payment_settings(clinic: Clinic) -> dict:
    return {
        "clinic_name": clinic.name,
        "upi_id": clinic.upi_id,
        "configured": bool(clinic.upi_id),
    }


@router.get("/payment-settings")
def patient_payment_settings(db: Session = Depends(get_db),
                             actor=Depends(get_current_user)):
    require_patient(actor)
    clinic = db.query(Clinic).filter_by(id=actor.clinic_id).first()
    if not clinic:
        raise HTTPException(status_code=404, detail="Hospital not found")
    return serialize_payment_settings(clinic)


@router.get("/admin/payment-settings")
def get_payment_settings(db: Session = Depends(get_db),
                         actor=Depends(require_roles(Role.STORE_MANAGER))):
    clinic = db.query(Clinic).filter_by(id=actor.clinic_id).first()
    if not clinic:
        raise HTTPException(status_code=404, detail="Hospital not found")
    return serialize_payment_settings(clinic)


@router.put("/admin/payment-settings")
def set_payment_settings(data: PaymentSettingsIn, db: Session = Depends(get_db),
                         actor=Depends(require_roles(Role.STORE_MANAGER))):
    upi_id = data.upi_id.strip()
    vpa_parts = upi_id.split("@")
    if len(vpa_parts) != 2 or not all(vpa_parts) or any(character.isspace() for character in upi_id):
        raise HTTPException(status_code=422, detail="Enter a valid UPI ID, such as clinic@bank")
    clinic = db.query(Clinic).filter_by(id=actor.clinic_id).first()
    if not clinic:
        raise HTTPException(status_code=404, detail="Hospital not found")
    clinic.upi_id = upi_id
    db.commit()
    db.refresh(clinic)
    return serialize_payment_settings(clinic)


@router.get("/admin/products")
def admin_products(db: Session = Depends(get_db),
                   actor=Depends(require_roles(Role.CLINIC_ADMIN, Role.STORE_MANAGER))):
    return [serialize_product(product) for product in clinic_products(
        db, actor.clinic_id, active_only=False)]


@router.post("/admin/products")
def create_product(data: ProductCreateIn, db: Session = Depends(get_db),
                   actor=Depends(require_roles(Role.STORE_MANAGER))):
    if not data.name.strip() or not data.category.strip():
        raise HTTPException(status_code=422, detail="Item name and category are required")
    product = MedicineProduct(product_key=f"clinic-{uuid4().hex}", clinic_id=actor.clinic_id,
        name=data.name.strip(), category=data.category.strip(), description=data.description.strip(),
        unit_price=round(data.price, 2), is_active=True)
    db.add(product)
    db.commit()
    db.refresh(product)
    return serialize_product(product)


@router.get("")
def my_orders(page: int = Query(1, ge=1), page_size: int = Query(5, ge=1, le=50),
              db: Session = Depends(get_db), actor=Depends(get_current_user)):
    require_patient(actor)
    query = db.query(MedicineOrder).filter_by(patient_id=actor.id, clinic_id=actor.clinic_id)
    total = query.count()
    orders = (query.order_by(MedicineOrder.created_at.desc(), MedicineOrder.id.desc())
              .offset((page - 1) * page_size).limit(page_size).all())
    result = []
    for order in orders:
        delivery_name = db.query(User.full_name).filter(User.id == order.delivery_person_id).scalar() if order.delivery_person_id else None
        result.append({**serialize_order(order,
                            db.query(MedicineOrderItem).filter_by(order_id=order.id).all(),
                            db.query(MedicineOrderPayment).filter_by(order_id=order.id).all()),
                       "delivery_person_id": order.delivery_person_id,
                       "delivery_person_name": delivery_name})
    return {"items": result, "total": total, "page": page, "page_size": page_size}


@router.get("/admin")
def clinic_orders(page: int = Query(1, ge=1), page_size: int = Query(2, ge=1, le=50),
                  db: Session = Depends(get_db),
                  actor=Depends(require_roles(Role.STORE_MANAGER))):
    base = (db.query(MedicineOrder, User.full_name, User.email)
            .join(User, User.id == MedicineOrder.patient_id)
            .filter(MedicineOrder.clinic_id == actor.clinic_id))
    total = base.count()
    rows = (base.order_by(MedicineOrder.created_at.desc())
            .offset((page - 1) * page_size).limit(page_size).all())
    result = []
    for order, patient_name, patient_email in rows:
        item_rows = db.query(MedicineOrderItem).filter_by(order_id=order.id).all()
        payment_rows = db.query(MedicineOrderPayment).filter_by(order_id=order.id).order_by(MedicineOrderPayment.created_at).all()
        delivery_name = db.query(User.full_name).filter(User.id == order.delivery_person_id).scalar() if order.delivery_person_id else None
        result.append({**serialize_order(order, item_rows, payment_rows),
                       "patient_name": patient_name, "patient_email": patient_email,
                       "delivery_person_id": order.delivery_person_id,
                       "delivery_person_name": delivery_name})
    return {"items": result, "total": total, "page": page, "page_size": page_size}


@router.get("/assignable")
def assignable_orders(page: int = Query(1, ge=1), page_size: int = Query(5, ge=1, le=50),
                      db: Session = Depends(get_db),
                      actor=Depends(require_roles(Role.STORE_MANAGER))):
    query = (db.query(MedicineOrder, User.full_name, User.email)
             .join(User, User.id == MedicineOrder.patient_id)
             .filter(MedicineOrder.clinic_id == actor.clinic_id,
                     MedicineOrder.status.notin_(["DELIVERED", "CANCELLED"])))
    total = query.count()
    rows = (query.order_by(MedicineOrder.created_at.desc(), MedicineOrder.id.desc())
            .offset((page - 1) * page_size).limit(page_size).all())
    results = []
    for order, patient_name, patient_email in rows:
        items = db.query(MedicineOrderItem).filter_by(order_id=order.id).all()
        delivery_name = db.query(User.full_name).filter(User.id == order.delivery_person_id).scalar() if order.delivery_person_id else None
        results.append({**serialize_order(order, items), "patient_name": patient_name,
                        "patient_email": patient_email, "delivery_person_id": order.delivery_person_id,
                        "delivery_person_name": delivery_name})
    return {"items": results, "total": total, "page": page, "page_size": page_size}


@router.get("/delivery-staff")
def delivery_staff(db: Session = Depends(get_db),
                   actor=Depends(require_roles(Role.STORE_MANAGER))):
    staff = (db.query(User).filter_by(clinic_id=actor.clinic_id, role=Role.DELIVERY, is_active=True)
             .order_by(User.full_name).all())
    return [{"id": person.id, "name": person.full_name, "email": person.email} for person in staff]


@router.patch("/admin/{order_id}/delivery-person")
def assign_delivery_person(order_id: int, data: DeliveryAssignmentIn, db: Session = Depends(get_db),
                           actor=Depends(require_roles(Role.STORE_MANAGER))):
    order = db.query(MedicineOrder).filter_by(id=order_id, clinic_id=actor.clinic_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.status in ("DELIVERED", "CANCELLED"):
        raise HTTPException(status_code=409, detail="Completed or cancelled orders cannot be assigned")
    if data.delivery_person_id is not None:
        person = db.query(User).filter_by(id=data.delivery_person_id, clinic_id=actor.clinic_id,
                                          role=Role.DELIVERY, is_active=True).first()
        if not person:
            raise HTTPException(status_code=404, detail="Active delivery person not found in this hospital")
    order.delivery_person_id = data.delivery_person_id
    db.commit()
    return {"order_id": order.id, "delivery_person_id": order.delivery_person_id}


@router.get("/delivery")
def delivery_orders(db: Session = Depends(get_db), actor=Depends(require_roles(Role.DELIVERY))):
    rows = (db.query(MedicineOrder, User.full_name, User.email)
            .join(User, User.id == MedicineOrder.patient_id)
            .filter(MedicineOrder.clinic_id == actor.clinic_id,
                    MedicineOrder.delivery_person_id == actor.id)
            .order_by(MedicineOrder.created_at.desc()).limit(500).all())
    return [{**serialize_order(order, db.query(MedicineOrderItem).filter_by(order_id=order.id).all()),
             "patient_name": patient_name, "patient_email": patient_email}
            for order, patient_name, patient_email in rows]


@router.patch("/delivery/{order_id}/status")
def update_delivery_status(order_id: int, data: OrderStatusUpdateIn, db: Session = Depends(get_db),
                           actor=Depends(require_roles(Role.DELIVERY))):
    order = db.query(MedicineOrder).filter_by(id=order_id, clinic_id=actor.clinic_id,
                                              delivery_person_id=actor.id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    transitions = {"PREPARING": "OUT_FOR_DELIVERY", "OUT_FOR_DELIVERY": "DELIVERED"}
    if transitions.get(order.status) != data.status:
        raise HTTPException(status_code=409, detail=f"Delivery staff cannot move this order from {order.status} to {data.status}")
    order.status = data.status
    db.commit()
    db.refresh(order)
    items = db.query(MedicineOrderItem).filter_by(order_id=order.id).all()
    return {**serialize_order(order, items),
            "patient_name": db.query(User.full_name).filter(User.id == order.patient_id).scalar(),
            "patient_email": db.query(User.email).filter(User.id == order.patient_id).scalar()}


@router.patch("/admin/{order_id}/status")
def update_order_status(order_id: int, data: OrderStatusUpdateIn, db: Session = Depends(get_db),
                        actor=Depends(require_roles(Role.STORE_MANAGER))):
    transitions = {
        "PLACED": {"CONFIRMED", "CANCELLED"},
        "CONFIRMED": {"PREPARING", "CANCELLED"},
        "PREPARING": {"OUT_FOR_DELIVERY", "CANCELLED"},
        "OUT_FOR_DELIVERY": {"DELIVERED"},
        "DELIVERED": set(),
        "CANCELLED": set(),
    }
    order = db.query(MedicineOrder).filter_by(id=order_id, clinic_id=actor.clinic_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if data.status not in transitions.get(order.status, set()):
        raise HTTPException(status_code=409, detail=f"Order cannot move from {order.status} to {data.status}")
    order.status = data.status
    db.commit()
    db.refresh(order)
    items = db.query(MedicineOrderItem).filter_by(order_id=order.id).all()
    payments = db.query(MedicineOrderPayment).filter_by(order_id=order.id).order_by(MedicineOrderPayment.created_at).all()
    return serialize_order(order, items, payments)


@router.post("/admin/{order_id}/payments")
def record_order_payment(order_id: int, data: OrderPaymentIn, db: Session = Depends(get_db),
                         actor=Depends(require_roles(Role.STORE_MANAGER))):
    order = (db.query(MedicineOrder).filter_by(id=order_id, clinic_id=actor.clinic_id)
             .with_for_update().first())
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.status == "CANCELLED":
        raise HTTPException(status_code=409, detail="Cannot record a payment for a cancelled order")
    payments = db.query(MedicineOrderPayment).filter_by(order_id=order.id).all()
    paid_amount = round(sum(payment.amount for payment in payments), 2)
    amount_due = round(max(0, order.total_amount - paid_amount), 2)
    amount = round(data.amount, 2)
    if amount > amount_due:
        raise HTTPException(status_code=422, detail=f"Payment exceeds the remaining balance of {amount_due:.2f}")
    db.add(MedicineOrderPayment(order_id=order.id, amount=amount, method=data.method,
                                received_by=actor.id))
    order.payment_status = "PAID" if amount >= amount_due else "PARTIALLY_PAID"
    db.commit()
    items = db.query(MedicineOrderItem).filter_by(order_id=order.id).all()
    payments = db.query(MedicineOrderPayment).filter_by(order_id=order.id).order_by(MedicineOrderPayment.created_at).all()
    return serialize_order(order, items, payments)


@router.post("")
def create_order(data: OrderCreateIn, db: Session = Depends(get_db), actor=Depends(get_current_user)):
    require_patient(actor)
    available_products = {product_id: product for product_id, product in PRODUCT_BY_ID.items()}
    available_products.update({product.product_key: {
        "id": product.product_key, "name": product.name, "category": product.category,
        "price": product.unit_price,
    } for product in clinic_products(db, actor.clinic_id)})
    quantities: dict[str, int] = {}
    for line in data.items:
        if line.product_id not in available_products:
            raise HTTPException(status_code=422, detail=f"Unknown product: {line.product_id}")
        quantities[line.product_id] = quantities.get(line.product_id, 0) + line.quantity
        if quantities[line.product_id] > 99:
            raise HTTPException(status_code=422, detail="Maximum quantity per item is 99")

    address = data.delivery_address.strip()
    if len(address) < 10:
        raise HTTPException(status_code=422, detail="Enter a complete delivery address")
    clinic = db.query(Clinic).filter_by(id=actor.clinic_id).first()
    if not clinic:
        raise HTTPException(status_code=404, detail="Choose a hospital before placing an order")
    if data.payment_method == "UPI" and not clinic.upi_id:
        raise HTTPException(
            status_code=503,
            detail="UPI payments are not set up by this clinic yet. Choose cash on delivery or contact the clinic.",
        )

    subtotal = round(sum(available_products[product_id]["price"] * quantity
                         for product_id, quantity in quantities.items()), 2)
    total = round(subtotal + DELIVERY_CHARGE, 2)
    order = MedicineOrder(patient_id=actor.id, clinic_id=actor.clinic_id,
                          delivery_address=address, total_amount=total,
                          payment_method=data.payment_method,
                          payment_status="PENDING",
                          status="PLACED")
    db.add(order)
    db.flush()
    order_items = []
    for product_id, quantity in quantities.items():
        product = available_products[product_id]
        item = MedicineOrderItem(order_id=order.id, product_id=product_id,
            product_name=product["name"], unit_price=product["price"], quantity=quantity,
            line_total=round(product["price"] * quantity, 2))
        db.add(item)
        order_items.append(item)
    db.commit()
    db.refresh(order)
    return serialize_order(order, order_items, [])
